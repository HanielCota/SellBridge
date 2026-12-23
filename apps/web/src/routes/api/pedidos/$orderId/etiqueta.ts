import { createFileRoute } from "@tanstack/react-router";
import {
  getSupplierShipment,
  supplierShipsOrder,
  recordLabelsPrinted,
  recordLabelsWaiting,
} from "@sellbridge/database/repositories";
import {
  type ConfirmedPickup,
  hasMarketplaceCause,
  isRetryableError,
  LABEL_NOT_READY_CAUSE,
} from "@sellbridge/marketplaces";
import {
  conflictError,
  isAppError,
  notFoundError,
  validationError,
} from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import {
  type LabelFormat,
  labelFormatSchema,
  supplierTokenSchema,
} from "@sellbridge/shared/schemas";
import { z } from "zod";
import { authorizedParcelTenant } from "@sellbridge/database/repositories/marketplace-access";
import { database } from "@/lib/server/database";
import { appOriginFor } from "@/lib/server/app-origin";
import { assertSameOrigin } from "@/lib/server/http";
import { requireSellerRequest } from "@/lib/server/tenant-session";
import { labelErrorPage } from "@/features/fulfillment/label-error-page";
import { labelFileName } from "@/features/fulfillment/label-file-name";
import {
  labelAttemptOf,
  labelWaitingPage,
  MAX_LABEL_ATTEMPTS,
} from "@/features/fulfillment/label-waiting-page";
import { LABEL_RENEW_FIELD, SENT_LABEL_PARAM } from "@/features/fulfillment/label-request-fields";
import {
  openResellerLabels,
  recordResellerLabelsPrinted,
} from "@/features/fulfillment/reseller-label.server";
import { SUPPLIER_MAKES_LABEL_MESSAGE } from "@/features/fulfillment/shopee-label-maker";
import { missingPickupReason, withoutSenderAddress } from "@/features/fulfillment/shopee-pickup";
import { slowLabelReport } from "@/features/fulfillment/label-slow-report";
import { isLabelReaderRequest, labelReaderResponse } from "@/features/fulfillment/label-reader";
import {
  type LabelAsk,
  loadMarketplaceLabel,
  shopeePickupStep,
  type ShopeePickupStep,
} from "@/features/fulfillment/marketplace.server";
import {
  PICKUP_ADDRESS_FIELD,
  PICKUP_TIME_FIELD,
  pickupConfirmationPage,
  pickupMissingPage,
} from "@/features/fulfillment/pickup-page";
import { keepLabelRecord } from "@/features/fulfillment/label-records.server";
import {
  assertSupplierLabelAvailable,
  panelLabelIds,
  panelLabelShipmentId,
} from "@/lib/server/panel-label-access";
import { hasTokenInUrl, readLabelForm, tokenOf } from "@/lib/server/supplier-link-token";

async function tokenLabelShipmentId(token: string, orderId: string): Promise<string> {
  const shipment = await getSupplierShipment(database, supplierTokenSchema.parse(token));
  if (shipment.orderId !== orderId) {
    throw new Error("Acesso inválido");
  }

  assertSupplierLabelAvailable(shipment);
  return shipment.id;
}

/** The format the form asks for (`formato`); a form without one gets the PDF. */
function formatOf(form: URLSearchParams | null): LabelFormat {
  const asked = form?.get("formato") ?? null;
  if (asked === null) {
    return "pdf";
  }
  const format = labelFormatSchema.safeParse(asked);
  if (!format.success) {
    throw validationError("Escolha a etiqueta em PDF ou em ZPL.");
  }
  return format.data;
}

/** The parcel whose own label file the reseller wants to see again, on a sale typed by hand. */
function sentLabelParcel(request: Request): string | undefined {
  const asked = new URL(request.url).searchParams.get(SENT_LABEL_PARAM);
  if (asked === null) {
    return undefined;
  }
  const shipmentId = z.uuid().safeParse(asked);
  if (!shipmentId.success) {
    throw validationError("Abra a etiqueta pelo botão da página do pedido.");
  }
  return shipmentId.data;
}

/**
 * The reseller opens an existing label with a GET and requests Shopee labels with a POST.
 * The supplier posts a
 * form: the link's token (see supplier-link-token.ts), or, from the signed-in panel, its supplier
 * and parcel ids, and the format. A token in the URL, from an old link, is refused unread.
 */
async function labelRequest(
  request: Request,
  orderId: string,
): Promise<Omit<LabelOrder, "orderId">> {
  if (hasTokenInUrl(request)) {
    throw validationError("Abra a etiqueta pelo botão da página do pedido.");
  }
  if (request.method !== "POST") {
    const { tenantId } = await requireSellerRequest(request);
    return { tenantId, format: "pdf", form: null, sentLabelOf: sentLabelParcel(request) };
  }

  const form = await readLabelForm(request);
  const format = formatOf(form);
  const token = tokenOf(form);
  if (token !== null) {
    const shipmentId = await tokenLabelShipmentId(token, orderId);
    return {
      tenantId: await authorizedParcelTenant(database, shipmentId, orderId),
      supplierShipmentId: shipmentId,
      format,
      form,
    };
  }

  // Private forms can suppress Origin. Fetch Metadata still identifies same-origin submissions.
  if (request.headers.get("sec-fetch-site") !== "same-origin") {
    assertSameOrigin(request, appOriginFor(request.url));
  }

  const panelIds = panelLabelIds(form);
  if (panelIds !== null) {
    const shipmentId = await panelLabelShipmentId(request, orderId, panelIds);
    return {
      tenantId: await authorizedParcelTenant(database, shipmentId, orderId),
      supplierShipmentId: shipmentId,
      format,
      form,
    };
  }

  if (form?.get("solicitar") === "revenda") {
    const { tenantId } = await requireSellerRequest(request);
    // Issuing the label can schedule the pickup: on an order a supplier ships, that is the supplier's.
    if (await supplierShipsOrder(database, tenantId, orderId)) {
      throw conflictError(SUPPLIER_MAKES_LABEL_MESSAGE);
    }
    return { tenantId, format, form };
  }

  throw validationError("Abra a etiqueta pelo botão da página do pedido.");
}
/**
 * The label of an order allowed to see it, recorded on its parcel: emitted, or not released by
 * the marketplace yet. The supplier's list reads these records as the label's state.
 */
async function recordedLabel({ tenantId, orderId, supplierShipmentId }: LabelOrder, ask: LabelAsk) {
  const label = await recordingLabelWait(orderId, async () =>
    loadMarketplaceLabel(tenantId, orderId, ask),
  );
  await keepLabelRecord(
    async () =>
      await recordLabelsPrinted(database, [
        {
          orderId,
          supplierShipmentId,
          marketplaceShipmentId: label.shipmentId,
          trackingCode: label.trackingNumber,
        },
      ]),
  );
  return label;
}

/**
 * Runs a step that reads the marketplace for the label: a label it has not released yet is
 * recorded as waiting on the parcel, whichever step (pickup or label) learned it first.
 */
async function recordingLabelWait<Result>(
  orderId: string,
  step: () => Promise<Result>,
): Promise<Result> {
  try {
    return await step();
  } catch (error) {
    if (hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE)) {
      await keepLabelRecord(async () => await recordLabelsWaiting(database, [orderId]));
    }
    throw error;
  }
}
/**
 * The PDF opens in the browser, ready to print; the ZPL downloads as the text file the Zebra
 * printer's program sends, named like Mercado Livre's own (a .txt).
 */
function labelHeaders(format: LabelFormat, externalOrderId: string) {
  const fileName = labelFileName(format, externalOrderId);
  if (format === "zpl") {
    return {
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": `attachment; filename="${fileName}"`,
    };
  }
  return {
    "content-type": "application/pdf",
    "content-disposition": `inline; filename="${fileName}"`,
  };
}

const confirmedPickupSchema = z.object({
  addressId: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  pickupTimeId: z.string().trim().max(200),
});

/** The pickup the confirmation page sent back; null on a first request. */
function confirmedPickupOf(form: URLSearchParams | null): ConfirmedPickup | null {
  const addressId = form?.get(PICKUP_ADDRESS_FIELD) ?? null;
  if (addressId === null) {
    return null;
  }
  const parsed = confirmedPickupSchema.safeParse({
    addressId,
    pickupTimeId: form?.get(PICKUP_TIME_FIELD) ?? "",
  });
  if (!parsed.success) {
    throw validationError("Peça a etiqueta de novo pelo botão da página do pedido.");
  }
  const { pickupTimeId } = parsed.data;
  return {
    addressId: parsed.data.addressId,
    pickupTimeId: pickupTimeId === "" ? undefined : pickupTimeId,
  };
}

const PICKUP_READER_MESSAGES = {
  confirm:
    "Antes de liberar a etiqueta, a Shopee quer que você confirme onde e quando ela busca o pacote.",
  missing:
    "A Shopee não achou o endereço de coleta do fornecedor nesta loja. Abra a coleta para ver o que fazer.",
} as const;

/** What the forward window says when the step stops: a missing address goes in full, to copy. */
function pickupReaderMessage(step: Exclude<ShopeePickupStep, { kind: "proceed" }>): string {
  if (step.kind === "confirm" || step.missing.ambiguous) {
    return PICKUP_READER_MESSAGES[step.kind];
  }
  return `A loja ${step.missing.shopName} ainda não tem o endereço atual do fornecedor cadastrado na Shopee. Na Central do Vendedor da Shopee, cadastre e marque como coleta e devolução: ${step.missing.supplierAddress.join(" · ")}. Nenhuma etiqueta foi gerada.`;
}

function htmlPage(html: string, status: number): Response {
  return new Response(html, {
    status,
    headers: {
      "cache-control": "no-store",
      "content-type": "text/html; charset=utf-8",
      "referrer-policy": "no-referrer",
    },
  });
}

/**
 * A Shopee label whose carrier picks the parcel up waits for the requester to confirm where:
 * this returns the confirmation (or what is missing) as a page, or the pickup to schedule.
 */
async function pickupOrPage(
  request: Request,
  labelOrder: { tenantId: string; orderId: string; form: URLSearchParams | null },
): Promise<{ pickup: ConfirmedPickup | undefined } | Response> {
  if (request.method !== "POST") {
    return { pickup: undefined };
  }
  const { tenantId, orderId, form } = labelOrder;
  const confirmed = confirmedPickupOf(form);
  const step = await recordingLabelWait(orderId, async () =>
    shopeePickupStep(tenantId, orderId, confirmed),
  );
  if (step.kind === "proceed") {
    return { pickup: step.pickup };
  }
  if (step.kind === "missing") {
    logger.warn("web.label_refused", {
      status: 409,
      code: "CONFLICT",
      ...labelRefusalSubject(orderId),
      tenantId,
      reason: missingPickupReason(step.missing),
    });
  }
  // The forward window cannot show these pages: it offers to open them in a new tab.
  if (isLabelReaderRequest(request)) {
    return labelReaderResponse({ kind: "pickup", message: pickupReaderMessage(step) }, 409);
  }
  if (step.kind === "missing") {
    return htmlPage(pickupMissingPage(step.missing), 409);
  }
  const url = new URL(request.url);
  return htmlPage(
    pickupConfirmationPage({
      ...step.confirmation,
      form: form ?? new URLSearchParams(),
      action: url.pathname + url.search,
    }),
    200,
  );
}

interface LabelOrder {
  readonly tenantId: string;
  readonly orderId: string;
  readonly format: LabelFormat;
  readonly form: URLSearchParams | null;
  readonly supplierShipmentId?: string;
  readonly sentLabelOf?: string | undefined;
}

/**
 * The file the reseller sent for this parcel of a sale typed by hand, or null: then the label is
 * the marketplace's. Only the supplier's print counts; the reseller just looks at what was sent.
 */
async function sentLabelResponse(labelOrder: LabelOrder): Promise<Response | null> {
  const { tenantId, orderId, supplierShipmentId, sentLabelOf } = labelOrder;
  const shipmentId = supplierShipmentId ?? sentLabelOf;
  if (shipmentId === undefined) {
    return null;
  }
  const [label] = await openResellerLabels({ tenantId, orderId }, [shipmentId]);
  if (label === undefined && sentLabelOf !== undefined) {
    throw notFoundError("Este pacote não tem etiqueta enviada. Atualize a página do pedido.");
  }
  if (label === undefined) {
    return null;
  }
  if (supplierShipmentId !== undefined) {
    await recordResellerLabelsPrinted([label]);
  }
  return new Response(label.bytes, {
    headers: {
      ...labelHeaders(label.format, label.externalOrderId),
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}

async function labelResponse(request: Request, labelOrder: LabelOrder): Promise<Response> {
  const { format, form } = labelOrder;
  const sent = await sentLabelResponse(labelOrder);
  if (sent !== null) {
    return sent;
  }
  const step = await pickupOrPage(request, labelOrder);
  if (step instanceof Response) {
    return step;
  }
  const label = await recordedLabel(labelOrder, {
    format,
    allowGeneration: request.method === "POST",
    pickup: step.pickup,
    renewDocument: form?.get(LABEL_RENEW_FIELD) === "1",
  });
  return new Response(label.file.bytes, {
    headers: {
      ...labelHeaders(label.file.format, label.externalOrderId),
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
}

/**
 * Only a label the marketplace is still making comes out by itself. A label that waits on the
 * seller (TikTok Shop without a package, Mercado Livre not ready to print) is not retryable.
 */
function labelStillBeingMade(error: unknown): boolean {
  return hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE) && isRetryableError(error);
}

/**
 * The last automatic check found the label still not released: support sees it in Problemas,
 * one row per order, since nothing else tells anyone the label never came.
 */
function reportSlowLabel(labelOrder: LabelOrder, error: unknown, reader: boolean) {
  const attempt = labelOrder.form === null ? 1 : labelAttemptOf(labelOrder.form);
  if (attempt < MAX_LABEL_ATTEMPTS) {
    return;
  }
  const { reason, marketplaceAnswer } = slowLabelReport(error);
  logger.warn("web.label_slow", {
    tenantId: labelOrder.tenantId,
    orderId: labelOrder.orderId,
    problemKey: labelOrder.orderId,
    reader,
    reason,
    marketplaceAnswer,
  });
}

/**
 * A label the marketplace is still making waits instead of telling the requester to come back:
 * the forward window learns it as data, a tab gets a page that asks again by itself.
 */
async function labelOrWaitingPage(request: Request, labelOrder: LabelOrder): Promise<Response> {
  try {
    return await labelResponse(request, labelOrder);
  } catch (error) {
    if (!labelStillBeingMade(error)) {
      throw error;
    }
    const reader = isLabelReaderRequest(request);
    reportSlowLabel(labelOrder, error, reader);
    if (reader) {
      logger.info("web.label_waiting", { reader: true });
      return labelReaderResponse({ kind: "waiting" }, 202);
    }
    const { form } = labelOrder;
    if (form === null) {
      throw error;
    }
    logger.info("web.label_waiting", { attempt: labelAttemptOf(form) });
    const url = new URL(request.url);
    return htmlPage(labelWaitingPage({ form, action: url.pathname + url.search }), 202);
  }
}

/** The order a refusal belongs to, one Problemas row per order; nothing when the id is not one. */
function labelRefusalSubject(orderId: string): { orderId?: string; problemKey?: string } {
  const parsed = z.uuid().safeParse(orderId);
  if (!parsed.success) {
    return {};
  }
  return { orderId: parsed.data, problemKey: parsed.data };
}

async function handleLabel(request: Request, orderId: string) {
  // Known once the request is authorized: the Problemas row then names the account.
  let tenantId: string | undefined;
  try {
    const validOrderId = z.uuid().parse(orderId);
    const input = await labelRequest(request, validOrderId);
    tenantId = input.tenantId;
    return await labelOrWaitingPage(request, { ...input, orderId: validOrderId });
  } catch (error) {
    const statuses: Partial<Record<string, number>> = {
      UNAUTHORIZED: 401,
      FORBIDDEN: 403,
      NOT_FOUND: 404,
      CONFLICT: 409,
    };
    const status = isAppError(error) ? (statuses[error.code] ?? 400) : 400;
    const message = isAppError(error) ? error.userMessage : "Não foi possível gerar a etiqueta";
    // The reason only: never the token or the request URL. An error of ours keeps its message,
    // which support needs; it is scrubbed again before the Problemas page stores it.
    logger.warn("web.label_refused", {
      status,
      code: isAppError(error) ? error.code : "UNEXPECTED",
      ...labelRefusalSubject(orderId),
      ...(tenantId === undefined ? {} : { tenantId }),
      ...(hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE) ? { notReleased: true } : {}),
      ...(isAppError(error) ? { reason: withoutSenderAddress(message) } : { error }),
    });
    if (isLabelReaderRequest(request)) {
      return labelReaderResponse({ kind: "refused", message }, status);
    }
    // Opened in a new tab: a themed page instead of the plain-text view of the browser.
    return new Response(labelErrorPage(message), {
      status,
      headers: {
        "cache-control": "no-store",
        "content-type": "text/html; charset=utf-8",
        "referrer-policy": "no-referrer",
      },
    });
  }
}
export const Route = createFileRoute("/api/pedidos/$orderId/etiqueta")({
  server: {
    handlers: {
      GET: ({ request, params }) => handleLabel(request, params.orderId),
      POST: ({ request, params }) => handleLabel(request, params.orderId),
    },
  },
});
