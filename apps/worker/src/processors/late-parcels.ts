import {
  applyMarketplaceShipment,
  cancelLateParcel,
  findConnectedStoreById,
  listLateParcels,
  type LateParcel,
} from "@sellbridge/database/repositories";
import {
  type ConnectorRegistry,
  isFinalMarketplaceAnswer,
  isMarketplaceAuthError,
  isMarketplaceError,
  isOrderUnderReview,
  isReturnUnderReview,
  type StoreCredentials,
} from "@sellbridge/marketplaces";
import { logger } from "@sellbridge/shared/logger";
import { formatCents } from "@sellbridge/shared/money";
import {
  AUTOMATIC_LATE_REFUND_WINDOW_IN_DAYS,
  isLateRefundAutomatic,
} from "@sellbridge/shared/shipment-payments";
import { recordOrderUnderReview } from "../lib/order-reviews.ts";
import {
  decryptStoreCredentials,
  handleStoreAuthError,
  storeRateKey,
} from "../lib/store-access.ts";
import { type OrderIntakeDependencies, saveMarketplaceOrder } from "./order-intake.ts";
import type { TrackedShipping } from "./shipment-tracking.ts";

/** What Mercado Livre says about the parcel, with the step it is in before the carrier has it. */
export interface LateParcelShipping extends TrackedShipping {
  substatus: string | null;
}

export interface LateParcelDependencies extends OrderIntakeDependencies {
  connectors: ConnectorRegistry<"fetchOrder" | "orderResource">;
  acquireRateLimit: (key: string) => Promise<void>;
  /** Mercado Livre says "ready to ship" even after the parcel was dropped off: read apart. */
  readMercadoLivreShipping: (
    store: StoreCredentials,
    externalOrderId: string,
  ) => Promise<LateParcelShipping>;
}

/** A marketplace that does not answer gets this long before the team is asked to look. */
export const UNREADABLE_SALE_GRACE_IN_MS = 6 * 60 * 60 * 1000;

const TEAM_REASONS = {
  typed_sale: "a venda foi digitada à mão, então o SellBridge não consegue conferir se ela saiu",
  split_order: "o pedido foi dividido entre fornecedores e não dá para saber qual envio saiu",
  too_old: `o prazo da devolução venceu há mais de ${AUTOMATIC_LATE_REFUND_WINDOW_IN_DAYS} dias`,
  store_disconnected: "a loja do revendedor está desconectada e não dá para conferir a venda",
  sale_unreadable: "o canal de venda não informou a situação desta venda",
  sale_left: "o canal de venda diz que o pedido já saiu",
  account_offline: "a conta Asaas do fornecedor está desconectada do SellBridge",
} as const;
export type LateTeamReason = keyof typeof TEAM_REASONS;

/** Logged for the team's Problemas page, which offers the button that gives the money back. */
export function reportLateParcel(late: LateParcel, reason: LateTeamReason): void {
  logger.error("asaas.late_parcel_needs_team", {
    reason: `O fornecedor não enviou o pedido ${late.externalOrderId} no prazo e os ${formatCents(late.paidCents)} pagos não voltaram sozinhos: ${TEAM_REASONS[reason]}. Confira com o fornecedor. Se ele não enviou, use "Devolver ao revendedor".`,
    problemKey: late.paymentId,
    cause: reason,
    shipmentPaymentId: late.paymentId,
    shipmentId: late.shipmentId,
    supplierId: late.supplierId,
    tenantId: late.tenantId,
    orderId: late.orderId,
  });
}

/** What no marketplace answer can settle: the team looks before anything is cancelled. */
function knownTeamReason(late: LateParcel, now: Date): LateTeamReason | null {
  if (late.isTypedSale) {
    return "typed_sale";
  }
  if (late.isSplitOrder) {
    return "split_order";
  }
  return isLateRefundAutomatic(late.dueAt, now) ? null : "too_old";
}

/**
 * Mercado Livre steps in which the parcel is still with whoever posts it. Any other one
 * (`dropped_off`, `picked_up`, `in_hub`, one it creates later) may mean the parcel left.
 * Source: `GET /shipment_statuses`, gerenciamento-de-envios.
 */
const STILL_WITH_SUPPLIER_STATUSES: ReadonlySet<string> = new Set([
  "pending",
  "handling",
  "ready_to_ship",
  "stale_ready_to_ship",
]);
const STILL_WITH_SUPPLIER_SUBSTATUSES: ReadonlySet<string> = new Set([
  "ready_to_print",
  "printed",
  "stale",
  "delayed",
  "ready_for_pickup",
  "in_pickup_list",
  "ready_for_pkl_creation",
  "ready_to_pack",
  "packed",
]);

export function isStillWithSupplier(shipping: {
  status: string;
  substatus: string | null;
}): boolean {
  if (!STILL_WITH_SUPPLIER_STATUSES.has(shipping.status)) {
    return false;
  }
  if (shipping.status === "pending" || shipping.status === "handling") {
    return true;
  }
  return shipping.substatus === null || STILL_WITH_SUPPLIER_SUBSTATUSES.has(shipping.substatus);
}

type SaleReading = "with_supplier" | "wait" | LateTeamReason;

type ConnectedStore = NonNullable<Awaited<ReturnType<typeof findConnectedStoreById>>>;

/** Reads the sale again and saves it, as its notification would. */
async function rereadSale(
  dependencies: LateParcelDependencies,
  store: ConnectedStore & { accessTokenEnc: string },
  input: { late: LateParcel; readAt: Date },
): Promise<SaleReading> {
  const { late, readAt } = input;
  const credentials = decryptStoreCredentials(dependencies.cipher, store);
  const connector = dependencies.connectors[store.marketplace];
  await dependencies.acquireRateLimit(storeRateKey(store));
  const order = await connector.fetchOrder(
    credentials,
    connector.orderResource?.(late.externalOrderId) ?? late.externalOrderId,
  );
  const source = { storeConnectionId: store.id };
  const saved = await saveMarketplaceOrder(dependencies, store, { ...order, readAt }, source);
  // Nothing was saved, so nothing says where the parcel is: the money waits for the team.
  if (saved === null) {
    return "sale_unreadable";
  }
  if (saved.orderStatus === "shipped" || saved.orderStatus === "delivered") {
    return "sale_left";
  }
  if (store.marketplace !== "mercado_livre") {
    return "with_supplier";
  }
  await dependencies.acquireRateLimit(storeRateKey(store));
  const shipping = await dependencies.readMercadoLivreShipping(credentials, late.externalOrderId);
  await applyMarketplaceShipment(dependencies.database, late.tenantId, late.orderId, shipping);
  return isStillWithSupplier(shipping) ? "with_supplier" : "sale_left";
}

/**
 * A failed read waits a few hours before it reaches the team; a final refusal goes at once. A
 * request to cancel whose notice was lost is recorded, so the parcel is held until the decision.
 */
async function failedReading(
  dependencies: LateParcelDependencies,
  input: { store: ConnectedStore; late: LateParcel; now: Date; readAt: Date; error: unknown },
): Promise<SaleReading> {
  const { error, late, readAt, store } = input;
  if (isOrderUnderReview(error) && !isReturnUnderReview(error)) {
    await recordOrderUnderReview(dependencies.database, error, {
      storeConnectionId: store.id,
      externalOrderIds: [late.externalOrderId],
      now: readAt,
    });
    return "wait";
  }
  if (!isMarketplaceError(error) && !isMarketplaceAuthError(error)) {
    throw error;
  }
  const access = await handleStoreAuthError(dependencies.database, store, error);
  if (access === "expired") {
    return "store_disconnected";
  }
  const waited = input.now.getTime() - late.dueAt.getTime() >= UNREADABLE_SALE_GRACE_IN_MS;
  if (isFinalMarketplaceAnswer(error) || waited) {
    return "sale_unreadable";
  }
  logger.warn("asaas.late_parcel_sale_unread", { shipmentPaymentId: late.paymentId, error });
  return "wait";
}

async function readSale(
  dependencies: LateParcelDependencies,
  late: LateParcel,
  now: Date,
): Promise<SaleReading> {
  const store = await findConnectedStoreById(dependencies.database, late.storeConnectionId);
  if (store === null || store.accessTokenEnc === null) {
    return "store_disconnected";
  }
  const { accessTokenEnc } = store;
  const readAt = new Date();
  try {
    return await rereadSale(dependencies, { ...store, accessTokenEnc }, { late, readAt });
  } catch (error) {
    return failedReading(dependencies, { store, late, now, readAt, error });
  }
}

/** Whether the parcel is still late after its sale was read again (it left, or its date moved). */
async function isStillLate(
  dependencies: LateParcelDependencies,
  late: LateParcel,
  now: Date,
): Promise<boolean> {
  const [current] = await listLateParcels(dependencies.database, {
    now,
    paymentId: late.paymentId,
  });
  return current !== undefined;
}

/**
 * Settles one parcel paid and not shipped 24 hours after its deadline (Guilherme, 27/12/2026):
 * the sale is read again at the marketplace and, when it really did not leave, the parcel is
 * cancelled, so the usual refund of cancelled parcels sends the money back. What SellBridge cannot
 * be sure of goes to the team, who has a button for it.
 */
export function createLateParcelSettler(dependencies: LateParcelDependencies) {
  return async function settleLateParcel(late: LateParcel, now: Date): Promise<void> {
    const known = knownTeamReason(late, now);
    if (known !== null) {
      reportLateParcel(late, known);
      return;
    }
    const reading = await readSale(dependencies, late, now);
    if (reading === "wait" || !(await isStillLate(dependencies, late, now))) {
      return;
    }
    if (reading !== "with_supplier") {
      reportLateParcel(late, reading);
      return;
    }
    const cancelled = await cancelLateParcel(dependencies.database, {
      paymentId: late.paymentId,
      orderId: late.orderId,
      now,
      cancellation: { by: "sellbridge" },
    });
    if (cancelled) {
      logger.info("asaas.late_parcel_cancelled", {
        shipmentPaymentId: late.paymentId,
        shipmentId: late.shipmentId,
      });
    }
  };
}
export type SettleLateParcel = ReturnType<typeof createLateParcelSettler>;
