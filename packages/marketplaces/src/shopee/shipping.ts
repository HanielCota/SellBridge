import { z } from "zod";
import { logger } from "@sellbridge/shared/logger";
import {
  LABEL_NOT_READY_CAUSE,
  LABEL_WAIT_STEP_CAUSES,
  hasMarketplaceCause,
  isRetryableError,
  marketplaceError,
} from "../errors.ts";
import type { SaleParcelStage } from "../sale-parcel-stage.ts";
import type { StoreCredentials } from "../types.ts";
import { requestShop, requestShopPdf, type ShopeeContext, type ShopRequest } from "./client.ts";
import type { ShopeeEnvelope } from "./schemas.ts";
import { readOrderPackages } from "./orders.ts";

const PDF_DOCUMENT_TYPE = "NORMAL_AIR_WAYBILL";
const NOT_CREATED = "logistics.shipping_document_should_print_first";
const ALREADY_SHIPPED = "logistics.package_already_shipped";
const INVOICE_ERRORS = ["logistics.lack_of_invoice_data", "lack_of_invoice_data"];
const ARRANGED = new Set([
  "LOGISTICS_REQUEST_CREATED",
  "LOGISTICS_PICKUP_DONE",
  "LOGISTICS_DELIVERY_DONE",
]);
const labelWaitingCodes = [
  "logistics.download_later",
  "logistics.package_can_not_print",
  "logistics.logistic_order_is_locked_on_creating",
];
/** Order statuses whose shipment the seller arranges: the first time, or after a failed pickup. */
const ARRANGEABLE_STATUSES = ["READY_TO_SHIP", "RETRY_SHIP"];
const LOGISTICS_MODULE = "logistics.";
const TRY_AGAIN_LATER = "try again later";
/**
 * v2.logistics.ship_order uses these names for "System error, please try again later." and for
 * refusals that never pass (an address the carrier does not serve), so the message decides.
 */
const SHIP_ORDER_BUSY_ERRORS: ReadonlySet<string> = new Set(["error_param", "error_other"]);
/** v2.logistics.download_shipping_document: "please try again later". It only reads the file. */
const DOWNLOAD_BUSY_ERRORS = ["package_print_failed", "error_network"];

const shippingParametersSchema = z.object({
  info_needed: z.object({
    dropoff: z.array(z.string()).nullish(),
    pickup: z.array(z.string()).nullish(),
  }),
  dropoff: z.object({}).nullish(),
  pickup: z
    .object({
      address_list: z.array(
        z.object({
          address_id: z.number().int().positive(),
          address_flag: z.array(z.string()).nullish(),
          address: z.string().max(500).nullish(),
          district: z.string().max(200).nullish(),
          town: z.string().max(200).nullish(),
          city: z.string().max(200).nullish(),
          state: z.string().max(200).nullish(),
          zipcode: z.string().max(20).nullish(),
          time_slot_list: z
            .array(
              z.object({
                pickup_time_id: z.string().min(1),
                date: z.number().int().nonnegative().max(253_402_300_799).nullish(),
                time_text: z.string().max(200).nullish(),
                flags: z.array(z.string()).nullish(),
              }),
            )
            .nullish(),
        }),
      ),
    })
    .nullish(),
});

/** After creating a document, Shopee usually finishes it within seconds: check a few times. */
const DOCUMENT_CHECKS_AFTER_CREATE = 4;
const DOCUMENT_CHECK_INTERVAL_IN_MS = 2_000;
const LOGGED_SHOPEE_TEXT_LENGTH = 300;

const trackingSchema = z.object({
  tracking_number: z.string().nullish(),
  hint: z.string().nullish(),
});
const documentResultSchema = z.object({
  result_list: z.array(
    z.object({
      order_sn: z.string(),
      package_number: z.string().nullish(),
      status: z.string().nullish(),
      fail_error: z.string().nullish(),
      fail_message: z.string().nullish(),
      selectable_shipping_document_type: z.array(z.string()).nullish(),
      suggest_shipping_document_type: z.string().nullish(),
    }),
  ),
});

/** A pickup address of the reseller's Shopee shop, with the time slot Shopee would take. */
export interface ShopeePickupChoice {
  readonly addressId: number;
  readonly flags: readonly string[];
  readonly address: string;
  readonly district: string;
  readonly city: string;
  readonly state: string;
  readonly zipcode: string;
  readonly pickupTimeId: string | undefined;
  readonly pickupDate: Date | undefined;
  readonly timeText: string | undefined;
}

/** Whether a label needs the carrier's pickup scheduled first, and where it can be. */
export type ShopeePickupOptions =
  { kind: "not_needed" } | { kind: "pickup"; addresses: readonly ShopeePickupChoice[] };

/** The pickup the person asking for the label confirmed. */
export interface ConfirmedPickup {
  readonly addressId: number;
  readonly pickupTimeId: string | undefined;
}

/** Why a Shopee label waits: the pickup address must be confirmed before it is scheduled. */
export const PICKUP_CONFIRMATION_CAUSE = "pickup_confirmation_needed";

export interface LabelRequest {
  context: ShopeeContext;
  store: StoreCredentials;
  parcel: { order_sn: string; package_number?: string };
}

type LabelWaitStep = keyof typeof LABEL_WAIT_STEP_CAUSES;

function waitForLabel(step: LabelWaitStep | null = null, shopeeAnswer?: string) {
  return marketplaceError(
    "A Shopee ainda está preparando a etiqueta. Tente de novo em instantes.",
    {
      retryable: true,
      causes:
        step === null
          ? [LABEL_NOT_READY_CAUSE]
          : [LABEL_NOT_READY_CAUSE, LABEL_WAIT_STEP_CAUSES[step]],
      issues: shopeeAnswer === undefined || shopeeAnswer.trim() === "" ? [] : [shopeeAnswer],
    },
  );
}

/** Shopee's own words, one line and short, for support. */
function shopeeText(text: string | null | undefined) {
  return text?.replace(/\s+/g, " ").slice(0, LOGGED_SHOPEE_TEXT_LENGTH);
}

/**
 * A wait Shopee reported without refusing anything (no tracking number yet, document still
 * processing): logged, since no refusal log tells support which step the label waits on.
 */
function labelStillWaiting(
  step: LabelWaitStep,
  request: LabelRequest,
  shopeeAnswer?: string | null,
) {
  const answer = shopeeText(shopeeAnswer);
  logger.warn("shopee.label_waiting", {
    step,
    orderSn: request.parcel.order_sn,
    shopeeAnswer: answer,
  });
  return waitForLabel(step, answer);
}

function documentFailed(request: LabelRequest, failMessage: string | null | undefined) {
  logger.warn("shopee.label_document_failed", {
    orderSn: request.parcel.order_sn,
    failMessage: shopeeText(failMessage),
  });
  return marketplaceError(
    "A Shopee não conseguiu gerar a etiqueta deste pedido. Emita a etiqueta pela Central do Vendedor da Shopee e, se lá também falhar, fale com o suporte da Shopee.",
    { retryable: false, causes: ["shopee_document_failed"] },
  );
}

function invoiceRequired() {
  return marketplaceError(
    "A Shopee só libera a etiqueta depois que a nota fiscal da venda é anexada ao pedido. A revenda envia a nota pelo SellBridge ou pela Central do Vendedor da Shopee: tente de novo em alguns minutos.",
    {
      retryable: false,
    },
  );
}

function arrangeInSellerCenter() {
  return marketplaceError(
    "Organize o envio deste pedido na Central do Vendedor da Shopee e volte para emitir a etiqueta.",
    {
      retryable: false,
    },
  );
}

function allocationPending(envelope: ShopeeEnvelope) {
  return envelope.error === "logistics.error_param" &&
    envelope.message?.toLowerCase().includes("being allocated") === true
    ? waitForLabel()
    : null;
}

/** Shopee sends an error name with its module in front or without it. */
function withoutModule(error: string) {
  return error.startsWith(LOGISTICS_MODULE) ? error.slice(LOGISTICS_MODULE.length) : error;
}

/**
 * Asking again is safe: each new label request reads the order first and only arranges a shipment
 * Shopee still reports as not arranged.
 */
function shipOrderBusy(envelope: ShopeeEnvelope) {
  const isBusy =
    SHIP_ORDER_BUSY_ERRORS.has(withoutModule(envelope.error ?? "")) &&
    envelope.message?.toLowerCase().includes(TRY_AGAIN_LATER) === true;
  return isBusy ? waitForLabel() : allocationPending(envelope);
}

function isDownloadBusy(error: unknown) {
  return DOWNLOAD_BUSY_ERRORS.some(
    (code) =>
      hasMarketplaceCause(error, code) || hasMarketplaceCause(error, `${LOGISTICS_MODULE}${code}`),
  );
}

function callLogistics<Result>(
  request: LabelRequest,
  call: Omit<ShopRequest<Result>, "accessToken" | "shopId">,
) {
  return requestShop(request.context, {
    explainRefusal: allocationPending,
    ...call,
    accessToken: request.store.accessToken,
    shopId: request.store.externalShopId,
  });
}

function pickupConfirmationNeeded() {
  return marketplaceError("Confirme o endereço de coleta antes de gerar a etiqueta da Shopee.", {
    retryable: false,
    causes: [PICKUP_CONFIRMATION_CAUSE],
  });
}

function chooseUnambiguous<Choice>(
  choices: readonly Choice[],
  preferred: (choice: Choice) => boolean,
) {
  if (choices.length === 1) {
    return choices[0];
  }

  const recommended = choices.filter(preferred);
  return recommended.length === 1 ? recommended[0] : undefined;
}

type ShopeeAddress = NonNullable<
  z.output<typeof shippingParametersSchema>["pickup"]
>["address_list"][number];

function pickupDate(seconds: number | null | undefined): Date | undefined {
  return seconds === undefined || seconds === null || seconds === 0
    ? undefined
    : new Date(seconds * 1_000);
}

function pickupChoice(entry: ShopeeAddress, needsTime: boolean): ShopeePickupChoice | null {
  const slot = chooseUnambiguous(
    entry.time_slot_list ?? [],
    (candidate) => candidate.flags?.includes("recommended") === true,
  );
  if (slot === undefined && needsTime) {
    return null;
  }
  const timeText = slot?.time_text?.trim() ?? "";
  return {
    addressId: entry.address_id,
    flags: entry.address_flag ?? [],
    address: entry.address?.trim() ?? "",
    district: (entry.district ?? entry.town ?? "").trim(),
    city: entry.city?.trim() ?? "",
    state: entry.state?.trim() ?? "",
    zipcode: entry.zipcode?.trim() ?? "",
    pickupTimeId: slot?.pickup_time_id,
    pickupDate: pickupDate(slot?.date),
    timeText: timeText === "" ? undefined : timeText,
  };
}

type Arrangement =
  | { kind: "dropoff" }
  | { kind: "already_arranged" }
  | { kind: "pickup"; addresses: ShopeePickupChoice[] };

/**
 * What the shipment takes: a drop-off, or a pickup at one of the shop's addresses. The pickup is
 * never scheduled on the shop's default address on its own: the address is confirmed first.
 */
function arrangement(parameters: z.output<typeof shippingParametersSchema>): Arrangement {
  const { dropoff, pickup } = parameters.info_needed;
  const addresses = parameters.pickup?.address_list ?? [];
  if (dropoff?.length === 0 && pickup == null && addresses.length === 0) {
    return { kind: "dropoff" };
  }

  // A drop-off offered next to the pickup (`dropoff: { branch_list: null }`) does not stop it.
  if (
    pickup == null ||
    pickup.some((field) => field !== "address_id" && field !== "pickup_time_id")
  ) {
    throw arrangeInSellerCenter();
  }

  const needsTime = pickup.includes("pickup_time_id");
  const choices = addresses.flatMap((entry) => pickupChoice(entry, needsTime) ?? []);
  if (choices.length === 0) {
    throw arrangeInSellerCenter();
  }
  return { kind: "pickup", addresses: choices };
}

/** The confirmed pickup, as Shopee still offers it: an address or a slot it changed is refused. */
function confirmedPickupBody(addresses: readonly ShopeePickupChoice[], confirmed: ConfirmedPickup) {
  const choice = addresses.find((entry) => entry.addressId === confirmed.addressId);
  if (choice === undefined || choice.pickupTimeId !== confirmed.pickupTimeId) {
    throw marketplaceError(
      "A Shopee mudou o endereço ou o horário da coleta. Peça a etiqueta de novo para confirmar.",
      { retryable: false },
    );
  }
  return { address_id: choice.addressId, pickup_time_id: choice.pickupTimeId };
}

function shipmentBody(choice: Arrangement, confirmed: ConfirmedPickup | undefined) {
  if (choice.kind === "already_arranged") {
    return null;
  }
  if (choice.kind === "dropoff") {
    return { dropoff: {} };
  }
  if (confirmed === undefined) {
    throw pickupConfirmationNeeded();
  }
  return { pickup: confirmedPickupBody(choice.addresses, confirmed) };
}

function explainArrangeError(error: unknown) {
  if (INVOICE_ERRORS.some((code) => hasMarketplaceCause(error, code))) {
    return invoiceRequired();
  }

  if (labelWaitingCodes.some((code) => hasMarketplaceCause(error, code))) {
    return waitForLabel();
  }

  return error;
}

async function readArrangement(request: LabelRequest) {
  try {
    const parameters = await callLogistics(request, {
      method: "GET",
      path: "/api/v2/logistics/get_shipping_parameter",
      payload: "response",
      schema: shippingParametersSchema,
      query: { order_sn: request.parcel.order_sn },
    });
    return arrangement(parameters);
  } catch (error) {
    if (hasMarketplaceCause(error, ALREADY_SHIPPED)) {
      return { kind: "already_arranged" } as const;
    }
    throw explainArrangeError(error);
  }
}

async function arrangeShipping(request: LabelRequest, confirmed: ConfirmedPickup | undefined) {
  const body = shipmentBody(await readArrangement(request), confirmed);
  if (body === null) {
    return;
  }
  try {
    await callLogistics(request, {
      method: "POST",
      path: "/api/v2/logistics/ship_order",
      payload: "top",
      schema: z.object({ request_id: z.string() }),
      json: { order_sn: request.parcel.order_sn, ...body },
      explainRefusal: shipOrderBusy,
    });
  } catch (error) {
    if (hasMarketplaceCause(error, ALREADY_SHIPPED)) {
      return;
    }
    throw explainArrangeError(error);
  }
}

function documentError(error: string, failMessage?: string | null) {
  if (labelWaitingCodes.includes(error)) {
    return waitForLabel();
  }

  if (INVOICE_ERRORS.includes(error)) {
    return invoiceRequired();
  }

  logger.warn("shopee.label_document_failed", {
    failError: error,
    failMessage: shopeeText(failMessage),
  });
  return marketplaceError("A Shopee recusou a etiqueta. Confira o envio na Central do Vendedor.", {
    retryable: false,
    causes: [error],
  });
}

function resultForParcel(response: z.output<typeof documentResultSchema>, request: LabelRequest) {
  const result = response.result_list.find(
    (row) =>
      row.order_sn === request.parcel.order_sn &&
      (request.parcel.package_number === undefined ||
        !row.package_number ||
        row.package_number === request.parcel.package_number),
  );
  if (result === undefined) {
    throw marketplaceError("A Shopee não retornou a etiqueta do pedido solicitado.", {
      retryable: false,
    });
  }

  return result;
}

function documentParcel(request: LabelRequest) {
  return { ...request.parcel, shipping_document_type: PDF_DOCUMENT_TYPE };
}

/** A batch call Shopee failed as a whole keeps each order's reason in its row of `result_list`. */
function batchRowRefusal(request: LabelRequest) {
  return (envelope: ShopeeEnvelope, body: unknown) => {
    if (
      envelope.error !== "common.batch_api_all_failed" ||
      typeof body !== "object" ||
      body === null
    ) {
      return allocationPending(envelope);
    }

    const parsed = documentResultSchema.safeParse(Reflect.get(body, "response"));
    const row = parsed.success
      ? parsed.data.result_list.find((result) => result.order_sn === request.parcel.order_sn)
      : undefined;
    return row?.fail_error ? documentError(row.fail_error, row.fail_message) : null;
  };
}

type DocumentState =
  | { kind: "ready" }
  | { kind: "missing" }
  | { kind: "processing" }
  | { kind: "failed"; failMessage: string | null | undefined };

async function documentStatus(request: LabelRequest) {
  const response = await callLogistics(request, {
    method: "POST",
    path: "/api/v2/logistics/get_shipping_document_result",
    payload: "response",
    schema: documentResultSchema,
    json: { order_list: [documentParcel(request)] },
    explainRefusal: batchRowRefusal(request),
  });
  const result = resultForParcel(response, request);
  if (result.fail_error) {
    throw documentError(result.fail_error, result.fail_message);
  }

  return result;
}

/** get_shipping_document_result: READY, PROCESSING or FAILED; "print first" when never created. */
async function documentState(request: LabelRequest): Promise<DocumentState> {
  try {
    const result = await documentStatus(request);
    if (result.status === "READY") {
      return { kind: "ready" };
    }
    if (result.status === "FAILED") {
      return { kind: "failed", failMessage: result.fail_message };
    }
    return { kind: "processing" };
  } catch (error) {
    if (hasMarketplaceCause(error, NOT_CREATED)) {
      return { kind: "missing" };
    }
    throw error;
  }
}

/**
 * The document just created, checked a few times before the label is reported as waiting. A
 * document that fails right after it was created fails for a reason a new copy would not fix.
 */
async function untilDocumentReady(request: LabelRequest) {
  for (let check = 1; check <= DOCUMENT_CHECKS_AFTER_CREATE; check += 1) {
    await request.context.sleep(DOCUMENT_CHECK_INTERVAL_IN_MS);
    const state = await documentState(request);
    if (state.kind === "ready") {
      return;
    }
    if (state.kind === "failed") {
      throw documentFailed(request, state.failMessage);
    }
  }
  throw labelStillWaiting("document_processing", request);
}

/**
 * A document READY to download: an earlier one, or a new one when none exists or it failed.
 * Renewing asks for a new one over a document Shopee left processing: the requester's way out
 * when Shopee never finishes it.
 */
async function readyDocument(request: LabelRequest, renew: boolean): Promise<string | null> {
  const state = await documentState(request);
  if (state.kind === "ready") {
    return null;
  }
  if (state.kind === "processing" && !renew) {
    throw labelStillWaiting("document_processing", request);
  }
  if (state.kind === "processing") {
    logger.warn("shopee.label_document_renewed", { orderSn: request.parcel.order_sn });
  }
  if (state.kind === "failed") {
    logger.warn("shopee.label_document_recreated", {
      orderSn: request.parcel.order_sn,
      failMessage: shopeeText(state.failMessage),
    });
  }
  const trackingNumber = await requestDocument(request);
  await untilDocumentReady(request);
  return trackingNumber;
}

/** The new document's tracking number, the code its barcode carries. */
async function requestDocument(request: LabelRequest): Promise<string> {
  const tracking = await callLogistics(request, {
    method: "GET",
    path: "/api/v2/logistics/get_tracking_number",
    payload: "response",
    schema: trackingSchema,
    query: request.parcel,
  });
  if (!tracking.tracking_number) {
    // Shopee: the carrier assigns it; ask again within 5 minutes. `hint` may say why it is empty.
    throw labelStillWaiting("tracking_number", request, tracking.hint);
  }

  const parameters = await callLogistics(request, {
    method: "POST",
    path: "/api/v2/logistics/get_shipping_document_parameter",
    payload: "response",
    schema: documentResultSchema,
    json: { order_list: [request.parcel] },
    explainRefusal: batchRowRefusal(request),
  });
  const options = resultForParcel(parameters, request);
  if (options.fail_error) {
    throw documentError(options.fail_error, options.fail_message);
  }

  if (
    !options.selectable_shipping_document_type?.includes(PDF_DOCUMENT_TYPE) &&
    options.suggest_shipping_document_type !== PDF_DOCUMENT_TYPE
  ) {
    throw marketplaceError(
      "A Shopee não oferece etiqueta em PDF para este envio. Emita pelo formato disponível na Central do Vendedor.",
      {
        retryable: false,
      },
    );
  }

  const created = await callLogistics(request, {
    method: "POST",
    path: "/api/v2/logistics/create_shipping_document",
    payload: "response",
    schema: documentResultSchema,
    json: {
      order_list: [{ ...documentParcel(request), tracking_number: tracking.tracking_number }],
    },
    explainRefusal: batchRowRefusal(request),
  });
  const result = resultForParcel(created, request);
  if (result.fail_error) {
    throw documentError(result.fail_error, result.fail_message);
  }
  return tracking.tracking_number;
}

async function parcelTrackingNumber(request: LabelRequest): Promise<string | null> {
  const tracking = await callLogistics(request, {
    method: "GET",
    path: "/api/v2/logistics/get_tracking_number",
    payload: "response",
    schema: trackingSchema,
    query: request.parcel,
  });
  const code = tracking.tracking_number?.trim() ?? "";
  return code === "" ? null : code;
}

/**
 * The tracking number of a parcel whose document is ready, to keep on the order so a scan of the
 * label finds it. Never fails the label: without it, the label still prints.
 */
async function labelTrackingNumber(request: LabelRequest): Promise<string | null> {
  try {
    return await parcelTrackingNumber(request);
  } catch (error) {
    logger.warn("shopee.label_tracking_unread", { orderSn: request.parcel.order_sn, error });
    return null;
  }
}

/**
 * The tracking number Shopee gave the order, read when the supplier marks it as shipped and the
 * label left no code on the order. Null when Shopee has none yet (no label emitted).
 *
 * @throws {AppError} EXTERNAL_PROVIDER when Shopee split the order into packages, each with its own
 * code, or did not answer: neither means the order has no code yet.
 */
export async function readShopeeTrackingNumber(
  context: ShopeeContext,
  store: StoreCredentials,
  orderId: string,
): Promise<string | null> {
  const order = await readOrderPackages(context, store, orderId);
  if (isSplitIntoPackages(order)) {
    throw marketplaceError(
      "A Shopee dividiu este pedido em vários volumes, cada um com o seu código. Escreva o código de um dos volumes.",
      { retryable: false },
    );
  }
  const item = order.package_list?.[0];
  const parcel = {
    order_sn: order.order_sn,
    ...(item ? { package_number: item.package_number } : {}),
  };
  try {
    return await parcelTrackingNumber({ context, store, parcel });
  } catch (error) {
    if (isRetryableError(error) && !hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE)) {
      throw error;
    }
    logger.warn("shopee.dispatch_tracking_unread", { orderSn: order.order_sn, error });
    return null;
  }
}

/** Shopee gives each package its own label and code, so the order has no single one. */
function isSplitIntoPackages(order: Awaited<ReturnType<typeof readOrderPackages>>): boolean {
  return order.split_up === true || (order.package_list?.length ?? 0) > 1;
}

/** One PDF with the READY documents of these parcels: Shopee takes up to 50, of one carrier. */
export async function downloadDocuments(
  context: ShopeeContext,
  store: StoreCredentials,
  parcels: readonly LabelRequest["parcel"][],
) {
  try {
    return await requestShopPdf(context, {
      accessToken: store.accessToken,
      shopId: store.externalShopId,
      method: "POST",
      path: "/api/v2/logistics/download_shipping_document",
      json: { shipping_document_type: PDF_DOCUMENT_TYPE, order_list: parcels },
    });
  } catch (error) {
    throw isDownloadBusy(error) ? waitForLabel() : error;
  }
}

async function labelOrder(context: ShopeeContext, store: StoreCredentials, orderId: string) {
  const order = await readOrderPackages(context, store, orderId);
  if (isSplitIntoPackages(order)) {
    throw marketplaceError(
      "A Shopee dividiu este pedido em vários volumes. Imprima as etiquetas de cada volume na Central do Vendedor.",
      {
        retryable: false,
      },
    );
  }

  if (["INVOICE_PENDING", "PENDING_INVOICE"].includes(order.order_status)) {
    throw invoiceRequired();
  }

  if (
    ![...ARRANGEABLE_STATUSES, "PROCESSED", "SHIPPED", "TO_CONFIRM_RECEIVE", "COMPLETED"].includes(
      order.order_status,
    )
  ) {
    throw marketplaceError("A Shopee ainda não liberou este pedido para envio.", {
      retryable: false,
    });
  }

  const item = order.package_list?.[0];
  const parcel = {
    order_sn: order.order_sn,
    ...(item ? { package_number: item.package_number } : {}),
  };
  return {
    order,
    item,
    request: { context, store, parcel },
    needsArrangement:
      ARRANGEABLE_STATUSES.includes(order.order_status) &&
      !ARRANGED.has(item?.logistics_status ?? ""),
  };
}

/**
 * Order statuses past "nobody arranged it yet". One left out counts as still waiting: Shopee
 * reports a cancellation or a payment hold in its own notification.
 */
const PARCEL_STAGES: Readonly<Record<string, SaleParcelStage>> = {
  PROCESSED: "handled",
  RETRY_SHIP: "handled",
  TO_RETURN: "handled",
  CANCELLED: "handled",
  SHIPPED: "shipped",
  TO_CONFIRM_RECEIVE: "delivered",
  COMPLETED: "delivered",
};

/** Where the sale's parcel is on Shopee; one package already arranged counts for the order. */
export async function readParcelStage(
  context: ShopeeContext,
  store: StoreCredentials,
  orderId: string,
): Promise<SaleParcelStage> {
  const order = await readOrderPackages(context, store, orderId);
  const stage = Object.hasOwn(PARCEL_STAGES, order.order_status)
    ? PARCEL_STAGES[order.order_status]
    : undefined;
  if (stage !== undefined) {
    return stage;
  }
  const arranged = order.package_list?.some((item) => ARRANGED.has(item.logistics_status ?? ""));
  return arranged === true ? "handled" : "waiting";
}

/**
 * Where the carrier can pick up the order, read before the label is asked for: the shop's pickup
 * addresses, or "not needed" when the shipment is a drop-off or is already arranged.
 */
export async function readShopeePickupOptions(
  context: ShopeeContext,
  store: StoreCredentials,
  orderId: string,
): Promise<ShopeePickupOptions> {
  const label = await labelOrder(context, store, orderId);
  if (!label.needsArrangement) {
    return { kind: "not_needed" };
  }
  const choice = await readArrangement(label.request);
  return choice.kind === "pickup" ? choice : { kind: "not_needed" };
}

/** How a Shopee label is asked for: the pickup confirmed, and whether to renew its document. */
export interface ShopeeLabelAsk {
  readonly pickup?: ConfirmedPickup | undefined;
  readonly renewDocument?: boolean | undefined;
}

/** A refusal Shopee means as "not yet" becomes the label wait the requester understands. */
function asLabelWait(error: unknown) {
  return labelWaitingCodes.some((code) => hasMarketplaceCause(error, code))
    ? waitForLabel()
    : error;
}

/** The order arranged when it must be, and its label document READY to download. */
export async function preparedLabel(
  context: ShopeeContext,
  store: StoreCredentials,
  orderId: string,
  { pickup, renewDocument = false }: ShopeeLabelAsk = {},
) {
  const label = await labelOrder(context, store, orderId);
  try {
    if (label.needsArrangement) {
      await arrangeShipping(label.request, pickup);
    }
    const created = await readyDocument(label.request, renewDocument);
    const trackingNumber = created ?? (await labelTrackingNumber(label.request));
    return { ...label, trackingNumber };
  } catch (error) {
    throw asLabelWait(error);
  }
}

export async function getShopeeShippingLabel(
  context: ShopeeContext,
  store: StoreCredentials,
  orderId: string,
  ask: ShopeeLabelAsk = {},
) {
  const { order, item, request, trackingNumber } = await preparedLabel(
    context,
    store,
    orderId,
    ask,
  );
  try {
    const bytes = await downloadDocuments(context, store, [request.parcel]);
    return { bytes, packageId: item?.package_number ?? order.order_sn, trackingNumber };
  } catch (error) {
    throw asLabelWait(error);
  }
}
