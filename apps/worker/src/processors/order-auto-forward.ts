import type { Database } from "@sellbridge/database";
import {
  acceptReleasedShipments,
  autoForwardCandidate,
  type AutoForwardCandidate,
  forwardOrder,
  forwardRecipients,
  noteSupplierEmailFailed,
  queueReceivingAccountNotices,
  settleSaleHandledOutside,
} from "@sellbridge/database/repositories";
import {
  openShippingAddress,
  type SaleParcelStage,
  type StoreCredentials,
} from "@sellbridge/marketplaces";
import { isAppError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import type { SendEmail } from "@sellbridge/shared/mailer";
import { autoForwardJobSchema } from "@sellbridge/shared/queues";
import { type DeliveryAddress, deliveryAddressSchemaFor } from "@sellbridge/shared/schemas";
import { emailSupplierLinks } from "@sellbridge/shared/supplier-order-email";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import type { JobContext } from "../lib/job-context.ts";
import { resolveStoreCredentials } from "../lib/store-access.ts";

export interface AutoForwardDependencies {
  database: Database;
  cipher: TokenCipher;
  /** The sale's parcel on Mercado Livre: where it is, and its address (null when none usable). */
  readMercadoLivreParcel: (
    store: StoreCredentials,
    externalOrderId: string,
  ) => Promise<{ stage: SaleParcelStage; address: DeliveryAddress | null }>;
  /** Where the sale's parcel is on Shopee; its address came with the sale. */
  readShopeeParcelStage: (
    store: StoreCredentials,
    externalOrderId: string,
  ) => Promise<SaleParcelStage>;
  sendEmail: SendEmail;
  /** Origin the supplier links point to. */
  appUrl: string;
  /** AUTO_FORWARD_ENABLED: off, a job ends without touching the order. */
  enabled: boolean;
}

export type AutoForwardOutcome =
  "forwarded" | "disabled" | "not_eligible" | "handled_outside" | "no_address" | "gave_up";

/**
 * The address Shopee sent with the sale, when it is complete enough for the supplier: the same
 * check as the reseller's forward form. A missing district does not stop it (pickup points have
 * none); a missing street or CEP leaves the order with the reseller.
 */
function storedShopeeAddress(
  dependencies: AutoForwardDependencies,
  candidate: AutoForwardCandidate,
): DeliveryAddress | null {
  if (candidate.store.marketplace !== "shopee") {
    return null;
  }
  const opened = openShippingAddress(dependencies.cipher, candidate.shippingAddressEnc);
  if (opened === null) {
    return null;
  }
  const parsed = deliveryAddressSchemaFor("shopee").safeParse(opened);
  return parsed.success ? parsed.data : null;
}

interface SaleParcel {
  readonly stage: SaleParcelStage;
  readonly address: DeliveryAddress | null;
}

const AUTO_FORWARD_GAVE_UP_REASON =
  "O encaminhamento automático desistiu: o marketplace não informou a situação do envio nem o endereço em nenhuma tentativa. Encaminhe o pedido ao fornecedor à mão.";

/** The store's token; without one nobody can tell whether the sale was already sent. */
function storeCredentials(
  dependencies: AutoForwardDependencies,
  store: AutoForwardCandidate["store"],
): StoreCredentials {
  const credentials =
    store.status === "connected" ? resolveStoreCredentials(dependencies.cipher, store) : null;
  if (credentials === null) {
    throw new Error("The store has no access to read the parcel of the sale");
  }
  return credentials;
}

/** The sale's parcel read live; null when the marketplace or the sale gives no way to forward. */
async function readParcel(
  dependencies: AutoForwardDependencies,
  candidate: AutoForwardCandidate,
): Promise<SaleParcel | null> {
  const { store, externalOrderId } = candidate;
  if (store.marketplace === "mercado_livre") {
    const credentials = storeCredentials(dependencies, store);
    return dependencies.readMercadoLivreParcel(credentials, externalOrderId);
  }
  const address = storedShopeeAddress(dependencies, candidate);
  if (address === null) {
    return null;
  }
  const credentials = storeCredentials(dependencies, store);
  return { stage: await dependencies.readShopeeParcelStage(credentials, externalOrderId), address };
}

/**
 * The parcel, or "gave_up" to leave the order with the reseller. A marketplace that has not
 * created the parcel yet answers with an error: thrown for BullMQ to try again later, until the
 * last attempt, which gives up instead (the reseller still forwards by hand).
 */
async function readParcelOrGiveUp(
  dependencies: AutoForwardDependencies,
  job: JobContext,
  candidate: AutoForwardCandidate,
): Promise<SaleParcel | "gave_up" | null> {
  try {
    return await readParcel(dependencies, candidate);
  } catch (error) {
    if (job.attemptsMade + 1 < job.maxAttempts) {
      throw error;
    }
    logger.warn("order.auto_forward_gave_up", {
      orderId: candidate.orderId,
      tenantId: candidate.tenantId,
      storeConnectionId: candidate.store.id,
      reason: AUTO_FORWARD_GAVE_UP_REASON,
      problemKey: `auto-forward-gave-up:${candidate.orderId}`,
      error,
    });
    return "gave_up";
  }
}

/**
 * Someone already took care of the sale outside SellBridge: sending it to the supplier would ship
 * it twice. One that left follows its parcel; one with only a label stays for the reseller.
 */
async function leaveHandledSale(
  dependencies: AutoForwardDependencies,
  candidate: AutoForwardCandidate,
  stage: Exclude<SaleParcelStage, "waiting">,
): Promise<AutoForwardOutcome> {
  const { orderId, tenantId } = candidate;
  if (stage !== "handled") {
    await settleSaleHandledOutside(dependencies.database, { tenantId, orderId, status: stage });
  }
  logger.info("order.auto_forward_handled_outside", { orderId, tenantId, stage });
  return "handled_outside";
}

/** The forward itself; another forward that won the race ends as "not eligible", not a failure. */
async function forwardOnBehalf(
  dependencies: AutoForwardDependencies,
  candidate: AutoForwardCandidate,
  address: DeliveryAddress,
) {
  try {
    return await forwardOrder(dependencies.database, candidate.tenantId, {
      orderId: candidate.orderId,
      address,
      notes: "",
      actor: "sellbridge",
    });
  } catch (error) {
    if (isAppError(error) && error.code === "CONFLICT") {
      return null;
    }

    throw error;
  }
}

/**
 * Tells each supplier by e-mail. A failed e-mail keeps the forward (the parcel exists and the
 * reseller can share a new link) and says so in the parcel's history. The log carries ids only:
 * no address, e-mail or link.
 */
async function notifySuppliers(
  dependencies: AutoForwardDependencies,
  candidate: AutoForwardCandidate,
  links: readonly { shipmentId: string; token: string }[],
): Promise<void> {
  const recipients = await forwardRecipients(
    dependencies.database,
    candidate.tenantId,
    links.map((link) => link.shipmentId),
  );
  await emailSupplierLinks({
    recipients,
    links,
    appUrl: dependencies.appUrl,
    send: dependencies.sendEmail,
    onFailure: async (shipmentId, error) => {
      await noteSupplierEmailFailed(dependencies.database, candidate.tenantId, shipmentId);
      logger.warn("order.auto_forward_email_failed", {
        orderId: candidate.orderId,
        shipmentId,
        error,
      });
    },
  });
}

/** A failed auto-accept never undoes the forward: the sweep accepts the parcel a minute later. */
async function acceptForSuppliers(dependencies: AutoForwardDependencies, orderId: string) {
  try {
    await acceptReleasedShipments(dependencies.database, { orderId });
  } catch (error) {
    logger.error("order.auto_accept_failed", { orderId, error });
  }
}

/** A failed notice never undoes the forward: it is logged for Problemas. */
async function noticeReceivingAccountWaits(
  dependencies: AutoForwardDependencies,
  links: readonly { shipmentId: string }[],
): Promise<void> {
  const shipmentIds = links.map((link) => link.shipmentId);
  try {
    await queueReceivingAccountNotices(dependencies.database, shipmentIds);
  } catch (error) {
    logger.error("order.receiving_account_notice_failed", { shipmentIds, error });
  }
}

/** The forward and what follows it: the suppliers' accept, their e-mail and the account notice. */
async function forwardAndTell(
  dependencies: AutoForwardDependencies,
  candidate: AutoForwardCandidate,
  address: DeliveryAddress,
): Promise<AutoForwardOutcome> {
  const links = await forwardOnBehalf(dependencies, candidate, address);
  if (links === null) {
    return "not_eligible";
  }
  await acceptForSuppliers(dependencies, candidate.orderId);
  await notifySuppliers(dependencies, candidate, links);
  await noticeReceivingAccountWaits(dependencies, links);
  logger.info("order.auto_forwarded", {
    orderId: candidate.orderId,
    tenantId: candidate.tenantId,
    shipments: links.length,
  });
  return "forwarded";
}

/**
 * Forwards a paid order to its suppliers on its own, to the address the marketplace has for the
 * sale, and e-mails each supplier its link (item 21.b): the address stored with the sale
 * (Shopee) or read live (Mercado Livre). Anything that is not clear-cut (an item without a
 * supplier, a supplier without e-mail, no address, a parcel someone already arranged) leaves the
 * order to the reseller.
 */
export function createAutoForwardProcessor(dependencies: AutoForwardDependencies) {
  return async function processAutoForward(job: JobContext): Promise<AutoForwardOutcome> {
    if (!dependencies.enabled) {
      return "disabled";
    }
    const { orderId } = autoForwardJobSchema.parse(job.data);
    const candidate = await autoForwardCandidate(dependencies.database, orderId);
    if (candidate === null || candidate.blocker !== null) {
      logger.info("order.auto_forward_skipped", { orderId, blocker: candidate?.blocker ?? null });
      return "not_eligible";
    }
    const parcel = await readParcelOrGiveUp(dependencies, job, candidate);
    if (parcel === "gave_up") {
      return "gave_up";
    }
    if (parcel !== null && parcel.stage !== "waiting") {
      return leaveHandledSale(dependencies, candidate, parcel.stage);
    }
    if (parcel === null || parcel.address === null) {
      logger.info("order.auto_forward_no_address", { orderId });
      return "no_address";
    }
    return forwardAndTell(dependencies, candidate, parcel.address);
  };
}
