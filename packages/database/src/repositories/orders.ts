import { type AppError, type AppErrorDetails, conflictError } from "@sellbridge/shared/errors";
import type { BillingRules } from "@sellbridge/shared/billing";
import { and, eq, inArray } from "drizzle-orm";
import type { OrderEventData } from "@sellbridge/shared/public-api";
import {
  paidAtOfKnownOrder,
  paidAtOfNewOrder,
  reversedAtOfKnownOrder,
  reversedAtOfNewOrder,
} from "@sellbridge/shared/sale-date";
import type { Database, Transaction } from "../client.ts";
import {
  listings,
  listingTargets,
  marketplaceListingLinks,
  orderItems,
  orders,
  orderShipments,
  storeConnections,
  supplierProducts,
} from "../schema/index.ts";
import { reconciledOrderStatus } from "./fulfillment-status.ts";
import { recordApiEvent } from "./api-events.ts";
import { assertBillingSaleAccess, lockBillingTenant, nextFreeSaleSlot } from "./billing.ts";
import { syncMarketplaceRefund } from "./marketplace-refunds.ts";
import {
  findOrderBySaleNumber,
  freeCancelledSaleNumber,
  lockSaleNumber,
  type SaleNumber,
} from "./order-number.ts";
import { type EndedCancelRequest, releaseHeldParcels } from "./cancel-request-release.ts";
import { recordOrderStatusChange } from "./order-status-changes.ts";
import { dispatchedOrderStatus, moveParcelWithOrder } from "./marketplace-order-parcel.ts";
import { cancelQueuedParcelsOfCancelledSale } from "./sale-cancellation.ts";
import { applyStockMoves, reserveShortItems } from "./stock-reservations.ts";
import { resolveSizesOfLinkedAds, type SoldAdSize } from "./ad-size-links.ts";
import { takeOverTypedSale } from "./typed-sale-takeover.ts";

export interface IncomingOrder {
  externalOrderId: string;
  status: (typeof orders.$inferInsert)["status"];
  totalCents: number;
  /** True when the channel did not confirm the total this time: a stored total is kept. */
  totalIsEstimate?: boolean | undefined;
  /** Omitted when the channel has yet to report its fee. */
  marketplaceFeeCents?: number | undefined;
  /** Money given back to the buyer so far; omitted when the source does not report it. */
  refundedCents?: number | undefined;
  /** What the seller pays to ship the sale; omitted when unknown, which keeps the one stored. */
  sellerShippingCents?: number | undefined;
  buyerName: string | null;
  /** The marketplace cart the order was bought in; omitted or null keeps the one stored. */
  packId?: string | null | undefined;
  /** Encrypted shipping address; omitted or null keeps the one already stored. */
  shippingAddressEnc?: string | null | undefined;
  orderedAt: Date;
  /** When the marketplace was read; a request to cancel recorded after it is still open. */
  readAt?: Date | undefined;
  items: { externalListingId: string; title: string; quantity: number; unitPriceCents: number }[];
}

export type UpsertOrderResult = {
  status: "created" | "updated";
  orderId: string;
  previousStatus: IncomingOrder["status"] | null;
  orderStatus: IncomingOrder["status"];
  /** Stock moves for this order and recovered shortages; above zero, sync the marketplaces. */
  stockMoves: number;
  /** Set when this write ended the buyer's request to cancel and the sale goes on. */
  cancelRefusedAt?: Date | undefined;
};
type OrderWriteResult = Omit<UpsertOrderResult, "stockMoves">;

interface ResolvedListing {
  /** Null for a manual sale: the product was sold without one of our listings. */
  listingTargetId: string | null;
  supplierProductId: string;
  costCents: number;
}

/** Maps marketplace listing ids of this store to our listing targets and supplier costs. */
async function resolvePublishedListings(
  database: Database,
  tenantId: string,
  storeConnectionId: string,
  externalIds: string[],
): Promise<Map<string, ResolvedListing>> {
  if (externalIds.length === 0) {
    return new Map();
  }
  const rows = await database
    .select({
      externalId: listingTargets.externalId,
      listingTargetId: listingTargets.id,
      supplierProductId: supplierProducts.id,
      costCents: supplierProducts.costCents,
    })
    .from(listingTargets)
    .innerJoin(listings, eq(listings.id, listingTargets.listingId))
    .innerJoin(supplierProducts, eq(supplierProducts.id, listings.supplierProductId))
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        eq(listingTargets.storeConnectionId, storeConnectionId),
        inArray(listingTargets.externalId, externalIds),
      ),
    );
  return new Map(
    rows.flatMap(({ externalId, ...listing }): [string, ResolvedListing][] =>
      externalId ? [[externalId, listing]] : [],
    ),
  );
}

/**
 * Ads the reseller made directly on the marketplace and tied to a catalog product
 * (listing-links.ts): the sale reaches the supplier, with no listing target of ours.
 */
async function resolveLinkedListings(
  database: Database,
  tenantId: string,
  storeConnectionId: string,
  externalIds: string[],
): Promise<Map<string, ResolvedListing>> {
  if (externalIds.length === 0) {
    return new Map();
  }
  const rows = await database
    .select({
      externalId: marketplaceListingLinks.externalListingId,
      supplierProductId: supplierProducts.id,
      costCents: supplierProducts.costCents,
    })
    .from(marketplaceListingLinks)
    .innerJoin(supplierProducts, eq(supplierProducts.id, marketplaceListingLinks.supplierProductId))
    .where(
      and(
        eq(marketplaceListingLinks.tenantId, tenantId),
        eq(marketplaceListingLinks.storeConnectionId, storeConnectionId),
        inArray(marketplaceListingLinks.externalListingId, externalIds),
      ),
    );
  return new Map(
    rows.map(({ externalId, ...listing }): [string, ResolvedListing] => [
      externalId,
      { ...listing, listingTargetId: null },
    ]),
  );
}

/**
 * A listing published here wins; only the ids it does not know look for a reseller's link, and
 * a size still unknown looks at the other sizes of its ad.
 */
async function resolveListings(
  database: Database,
  tenantId: string,
  storeConnectionId: string,
  sold: readonly SoldAdSize[],
): Promise<Map<string, ResolvedListing>> {
  const externalIds = sold.map((item) => item.externalListingId);
  const published = await resolvePublishedListings(
    database,
    tenantId,
    storeConnectionId,
    externalIds,
  );
  const unknown = [...new Set(externalIds)].filter((externalId) => !published.has(externalId));
  const linked = await resolveLinkedListings(database, tenantId, storeConnectionId, unknown);
  const stillUnknown = sold.filter(
    (item) => !published.has(item.externalListingId) && !linked.has(item.externalListingId),
  );
  const sizes = await resolveSizesOfLinkedAds(database, tenantId, storeConnectionId, stillUnknown);
  const sized = [...sizes].map(([externalId, product]): [string, ResolvedListing] => [
    externalId,
    { ...product, listingTargetId: null },
  ]);
  return new Map([...sized, ...linked, ...published]);
}

interface OrderWrite {
  readonly transaction: Transaction;
  readonly tenantId: string;
  readonly storeConnectionId: string;
  readonly marketplace: (typeof storeConnections.$inferSelect)["marketplace"];
  readonly order: IncomingOrder;
  readonly listingsByExternalId: Map<string, ResolvedListing>;
  /** When the marketplace store was connected; null for sales typed in by hand. */
  readonly storeConnectedAt: Date | null;
}

/** A marketplace sale made before its store was connected never takes a free slot. */
async function freeSaleSlotOfPaidSale(write: OrderWrite, orderedAt: Date) {
  if (write.storeConnectedAt !== null && orderedAt < write.storeConnectedAt) {
    return null;
  }
  return nextFreeSaleSlot(write.transaction, write.tenantId);
}

/** The first sync that sees the order delivered dates the delivery; later syncs keep that date. */
function deliveredAtOnUpdate(
  existing: typeof orders.$inferSelect,
  status: IncomingOrder["status"],
): Date | null {
  if (existing.deliveredAt !== null || status !== "delivered") {
    return existing.deliveredAt;
  }
  return new Date();
}

/** The marketplace reports the order's own status only once no return is under review. */
function returnReviewEndOnUpdate(existing: typeof orders.$inferSelect, now: Date): Date | null {
  if (existing.returnReviewStartedAt === null) {
    return null;
  }
  return existing.returnReviewEndedAt ?? now;
}

/** Public event snapshot of an order write (see packages/shared/src/public-api/events.ts). */
function orderEventData(
  write: OrderWrite,
  order: { orderId: string; orderedAt: Date; previousStatus: string | null },
): OrderEventData {
  return {
    orderId: order.orderId,
    externalOrderId: write.order.externalOrderId,
    storeId: write.storeConnectionId,
    status: write.order.status,
    previousStatus: order.previousStatus,
    totalCents: write.order.totalCents,
    orderedAt: order.orderedAt.toISOString(),
  };
}

/**
 * A sale takes a free slot when it is first paid and gives it back once cancelled or returned,
 * the same reversal the monthly reports take back.
 */
async function freeSaleSlotOfKnownOrder(
  write: OrderWrite,
  existing: typeof orders.$inferSelect,
  dates: { paidAt: Date | null; reversedAt: Date | null },
): Promise<number | null> {
  if (dates.reversedAt !== null) {
    return null;
  }
  if (existing.freeSaleSlot !== null) {
    return existing.freeSaleSlot;
  }
  if (existing.paidAt !== null || dates.paidAt === null) {
    return null;
  }
  return freeSaleSlotOfPaidSale(write, existing.orderedAt);
}

/**
 * The buyer's request to cancel this write ends: a status of its own means it was refused,
 * withdrawn or accepted. A read made before the request says nothing about it.
 */
function endedCancelRequest(
  write: OrderWrite,
  existing: typeof orders.$inferSelect,
  now: Date,
): EndedCancelRequest | null {
  const requestedAt = existing.cancelRequestedAt;
  if (requestedAt === null) {
    return null;
  }
  const { readAt, status } = write.order;
  const undone = status === "cancelled" || status === "returned";
  if (!undone && readAt !== undefined && readAt.getTime() < requestedAt.getTime()) {
    return null;
  }
  return { order: existing, requestedAt, now, saleGoesOn: status === "paid" };
}

async function updateExistingOrder(
  write: OrderWrite,
  existing: typeof orders.$inferSelect,
): Promise<OrderWriteResult> {
  if (existing.tenantId !== write.tenantId) {
    throw conflictError("Pedido pertence a outra conta");
  }
  const now = new Date();
  const paidAt = paidAtOfKnownOrder({ paidAt: existing.paidAt, status: write.order.status, now });
  const reversedAt = reversedAtOfKnownOrder({
    reversedAt: existing.reversedAt,
    paidAt,
    status: write.order.status,
    now,
  });
  const freeSaleSlot = await freeSaleSlotOfKnownOrder(write, existing, { paidAt, reversedAt });
  const ended = endedCancelRequest(write, existing, now);

  await write.transaction
    .update(orders)
    .set({
      status: write.order.status,
      totalCents: write.order.totalCents,
      marketplaceFeeCents: write.order.marketplaceFeeCents ?? existing.marketplaceFeeCents,
      sellerShippingCents: write.order.sellerShippingCents ?? existing.sellerShippingCents,
      deliveredAt: deliveredAtOnUpdate(existing, write.order.status),
      paidAt,
      freeSaleSlot,
      reversedAt,
      returnReviewEndedAt: returnReviewEndOnUpdate(existing, now),
      cancelRequestedAt: ended === null ? existing.cancelRequestedAt : null,
      // A later delivery without the address (a status-only update) never erases it.
      shippingAddressEnc: write.order.shippingAddressEnc ?? existing.shippingAddressEnc,
      marketplacePackId: write.order.packId ?? existing.marketplacePackId,
    })
    .where(eq(orders.id, existing.id));
  if (ended !== null) {
    await releaseHeldParcels(write.transaction, ended);
  }
  if (existing.status !== write.order.status) {
    await recordOrderStatusChange(write.transaction, {
      tenantId: write.tenantId,
      orderId: existing.id,
      status: write.order.status,
    });
  }
  return {
    status: "updated",
    orderId: existing.id,
    previousStatus: existing.status,
    orderStatus: write.order.status,
    ...(ended?.saleGoesOn === true ? { cancelRefusedAt: now } : {}),
  };
}

async function insertOrderItems(write: OrderWrite, orderId: string): Promise<void> {
  if (write.order.items.length === 0) {
    return;
  }
  await write.transaction.insert(orderItems).values(
    write.order.items.map((item) => {
      const listing = write.listingsByExternalId.get(item.externalListingId);
      return {
        tenantId: write.tenantId,
        orderId,
        listingTargetId: listing?.listingTargetId ?? null,
        supplierProductId: listing?.supplierProductId ?? null,
        externalListingId: item.externalListingId,
        title: item.title,
        quantity: item.quantity,
        unitPriceCents: item.unitPriceCents,
        unitCostCents: listing?.costCents ?? 0,
      };
    }),
  );
}

/** Null when another write created the same order a moment earlier (see `writeOrder`). */
async function createOrder(write: OrderWrite): Promise<OrderWriteResult | null> {
  const { order } = write;
  const paidAt = paidAtOfNewOrder({
    status: order.status,
    orderedAt: order.orderedAt,
    now: new Date(),
  });
  const reversedAt = reversedAtOfNewOrder({ status: order.status, paidAt });
  const freeSaleSlot =
    paidAt === null || reversedAt !== null
      ? null
      : await freeSaleSlotOfPaidSale(write, order.orderedAt);

  const [created] = await write.transaction
    .insert(orders)
    .values({
      tenantId: write.tenantId,
      storeConnectionId: write.storeConnectionId,
      externalOrderId: order.externalOrderId,
      status: order.status,
      totalCents: order.totalCents,
      marketplaceFeeCents: order.marketplaceFeeCents ?? 0,
      sellerShippingCents: order.sellerShippingCents ?? null,
      buyerName: order.buyerName,
      marketplacePackId: order.packId ?? null,
      shippingAddressEnc: order.shippingAddressEnc ?? null,
      orderedAt: order.orderedAt,
      deliveredAt: order.status === "delivered" ? order.orderedAt : null,
      paidAt,
      freeSaleSlot,
      reversedAt,
    })
    .onConflictDoNothing({ target: [orders.storeConnectionId, orders.externalOrderId] })
    .returning({ id: orders.id });
  if (!created) {
    return null;
  }
  await insertOrderItems(write, created.id);
  // The first step is the sale itself, dated when it happened, not when the sync saw it.
  await recordOrderStatusChange(write.transaction, {
    tenantId: write.tenantId,
    orderId: created.id,
    status: order.status,
    at: order.orderedAt,
  });
  return {
    status: "created",
    orderId: created.id,
    previousStatus: null,
    orderStatus: order.status,
  };
}

/** Physical progress of an order: a late marketplace update never moves it back down this ladder. */
const PROGRESS_RANK: Partial<Record<IncomingOrder["status"], number>> = {
  shipped: 2,
  delivered: 3,
};

/**
 * Final statuses the marketplace cannot undo, applied before the parcels are read. A return is
 * known from the shipments, not from the marketplace's order status, which stays "paid" (or
 * partially refunded): a returned order keeps that status until it is cancelled. A cancellation is
 * final on the marketplace. A notification fetched before the buyer cancelled can land after
 * the cancellation, so it must not reopen the order for forwarding and shipping.
 */
function keptFinalStatus(
  current: (typeof orders.$inferSelect)["status"],
  incoming: IncomingOrder["status"],
): IncomingOrder["status"] {
  if (
    (current === "returned" || current === "cancelled") &&
    ["pending", "paid", "shipped", "delivered"].includes(incoming)
  ) {
    return current;
  }

  return incoming;
}

/**
 * Physical progress, applied after the parcels are read: a dispatched order never becomes
 * "pending" again (a payment hold reported late), and a delivered one never goes back to
 * "shipped". Going back to "paid" stays possible: a parcel that failed to arrive puts the order
 * back in the work queue (see `reconciledOrderStatus`).
 */
function keptProgress(
  current: (typeof orders.$inferSelect)["status"],
  incoming: IncomingOrder["status"],
): IncomingOrder["status"] {
  if (current !== "shipped" && current !== "delivered") return incoming;
  if (incoming === "pending") return current;
  const incomingRank = PROGRESS_RANK[incoming];
  if (incomingRank !== undefined && incomingRank < (PROGRESS_RANK[current] ?? 0)) return current;
  return incoming;
}

/**
 * Shopee and TikTok Shop only report the order, so its parcel follows here, before the order's
 * status is read from the parcels. A sale cancelled after it left first settles where the parcel
 * is: one that already left is never taken for one still on the supplier's shelf.
 */
async function moveParcelOfOrder(
  transaction: Transaction,
  existing: typeof orders.$inferSelect,
  incoming: IncomingOrder["status"],
): Promise<void> {
  const reported = dispatchedOrderStatus(
    incoming === "cancelled" ? existing.status : keptProgress(existing.status, incoming),
  );
  if (reported !== null) {
    await moveParcelWithOrder(transaction, existing, reported);
  }
}

/**
 * Mercado Livre keeps an order "paid" after it ships. A sale that left without a parcel here (the
 * reseller sent it outside SellBridge) must not go back to waiting for its supplier.
 */
async function leftWithoutParcel(
  transaction: Transaction,
  existing: typeof orders.$inferSelect,
  incoming: IncomingOrder["status"],
): Promise<boolean> {
  if (incoming !== "paid" || dispatchedOrderStatus(existing.status) === null) {
    return false;
  }
  const parcels = await transaction.$count(orderShipments, eq(orderShipments.orderId, existing.id));
  return parcels === 0;
}

function saleNumberOf(write: OrderWrite): SaleNumber {
  return {
    tenantId: write.tenantId,
    marketplace: write.marketplace,
    externalOrderId: write.order.externalOrderId,
  };
}

async function takeOverTypedOrder(write: OrderWrite): Promise<boolean> {
  const taken = await takeOverTypedSale(write.transaction, {
    ...saleNumberOf(write),
    storeConnectionId: write.storeConnectionId,
    orderedAt: write.order.orderedAt,
    cancelled: write.order.status === "cancelled",
    items: write.order.items.map((item) => {
      const listing = write.listingsByExternalId.get(item.externalListingId);
      return {
        ...item,
        listingTargetId: listing?.listingTargetId ?? null,
        supplierProductId: listing?.supplierProductId ?? null,
      };
    }),
  });
  if (taken === null) {
    return false;
  }
  if (taken.itemsRemoved) {
    await insertOrderItems(write, taken.orderId);
  }
  return true;
}

async function writeOrder(write: OrderWrite): Promise<UpsertOrderResult> {
  // Locked so two syncs of the same order run one after the other: each sees the status the
  // other wrote, and a status change is recorded (and announced) once.
  const [existing] = await write.transaction
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.storeConnectionId, write.storeConnectionId),
        eq(orders.externalOrderId, write.order.externalOrderId),
      ),
    )
    .for("update");
  if (existing) {
    // A total the channel did not confirm (no discount known) never replaces a stored one.
    const totalCents =
      write.order.totalIsEstimate === true ? existing.totalCents : write.order.totalCents;
    const incoming = keptFinalStatus(existing.status, write.order.status);
    await moveParcelOfOrder(write.transaction, existing, incoming);
    const status = (await leftWithoutParcel(write.transaction, existing, incoming))
      ? existing.status
      : keptProgress(
          existing.status,
          await reconciledOrderStatus(write.transaction, existing.id, incoming),
        );
    const settled = { ...write, order: { ...write.order, status, totalCents } };
    const updated = await updateExistingOrder(settled, existing);
    if (status === "cancelled") {
      await cancelQueuedParcelsOfCancelledSale(write.transaction, existing);
    }
    const stockMoves = await applyStockMoves(write.transaction, existing.id, status);
    await syncMarketplaceRefund(write.transaction, {
      tenantId: write.tenantId,
      orderId: existing.id,
      status,
      totalCents,
      refundedCents: write.order.refundedCents,
    });
    await announceOrderChange(settled, updated, existing.orderedAt);
    return { ...updated, stockMoves };
  }
  await lockSaleNumber(write.transaction, saleNumberOf(write));
  if (await takeOverTypedOrder(write)) {
    // The typed order is this store's now: this write goes on as an update of it.
    return writeOrder(write);
  }
  const created = await createOrder(write);
  if (!created) {
    // Two notifications of a new order: the other one inserted it first (no row existed to lock).
    // Read it again, now locked, and apply this one as an update instead of failing on the key.
    return writeOrder(write);
  }
  const stockMoves = await applyStockMoves(write.transaction, created.orderId, write.order.status);
  await syncMarketplaceRefund(write.transaction, {
    tenantId: write.tenantId,
    orderId: created.orderId,
    status: write.order.status,
    totalCents: write.order.totalCents,
    refundedCents: write.order.refundedCents,
  });
  await announceOrderChange(write, created, write.order.orderedAt);
  return { ...created, stockMoves };
}

/**
 * The API event of an order write. Runs after stock moves so they never hold the event sequence
 * lock while waiting on a supplier import.
 */
async function announceOrderChange(
  write: OrderWrite,
  result: OrderWriteResult,
  orderedAt: Date,
): Promise<void> {
  // Re-deliveries of the same status (retries, total changes) are not news to integrators.
  if (result.previousStatus === result.orderStatus) {
    return;
  }
  await recordApiEvent(write.transaction, {
    tenantId: write.tenantId,
    type: result.status === "created" ? "order.created" : "order.status_changed",
    data: orderEventData(write, {
      orderId: result.orderId,
      orderedAt,
      previousStatus: result.previousStatus,
    }),
  });
}

async function storeOfOrder(database: Database, storeConnectionId: string) {
  const store = await database.query.storeConnections.findFirst({
    where: eq(storeConnections.id, storeConnectionId),
    columns: { connectedAt: true, marketplace: true },
  });
  if (store === undefined) {
    throw new Error(`Store connection ${storeConnectionId} not found`);
  }
  return store;
}

/**
 * Idempotent upsert of a marketplace order: the first delivery creates it with its items,
 * later deliveries (status changes, retries) only update status, totals and fee.
 * Items whose listing is not ours are kept without a product, so revenue is never lost; the
 * reports read them as unknown cost ("custo pendente") and leave the order out of the profit.
 * Every write also brings the supplier stock in line with the new status (stock-reservations.ts).
 */
export async function upsertMarketplaceOrder(
  database: Database,
  tenantId: string,
  storeConnectionId: string,
  order: IncomingOrder,
): Promise<UpsertOrderResult> {
  const listingsByExternalId = await resolveListings(
    database,
    tenantId,
    storeConnectionId,
    order.items,
  );
  const store = await storeOfOrder(database, storeConnectionId);
  // The account is locked only when the order becomes paid (see nextFreeSaleSlot).
  const result = await database.transaction(async (transaction) =>
    writeOrder({
      transaction,
      tenantId,
      storeConnectionId,
      marketplace: store.marketplace,
      order,
      listingsByExternalId,
      storeConnectedAt: store.connectedAt,
    }),
  );
  // Reclaim released units before the worker offers them on marketplaces. Retried terminal
  // events also recover a reservation attempt that failed after the order committed.
  const reserved = await reserveOrderShortages(database, result.orderId);
  return { ...result, stockMoves: result.stockMoves + reserved };
}

async function reserveOrderShortages(database: Database, orderId: string): Promise<number> {
  const items = await database
    .select({ productId: orderItems.supplierProductId })
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId));
  const productIds = [
    ...new Set(items.flatMap((item) => (item.productId ? [item.productId] : []))),
  ];
  return reserveShortItems(database, productIds);
}

export interface ManualOrderItem {
  readonly supplierProductId: string;
  readonly title: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
  readonly costCents: number;
}

export interface ManualOrder {
  readonly externalOrderId: string;
  readonly buyerName: string;
  readonly orderedAt: Date;
  /** What the channel keeps of the sale, in cents, from 0 up to the sale total. */
  readonly marketplaceFeeCents: number;
  readonly items: readonly ManualOrderItem[];
}

function manualListingId(supplierProductId: string): string {
  return `manual-${supplierProductId}`;
}

/** The order total in cents; the fee the reseller confirmed must fit inside it. */
function checkedManualTotalCents(order: ManualOrder): number {
  if (order.items.length === 0) {
    throw new Error("A manual order needs at least one item");
  }
  const totalCents = order.items.reduce(
    (total, item) => total + item.quantity * item.unitPriceCents,
    0,
  );
  const fee = order.marketplaceFeeCents;
  if (!Number.isSafeInteger(fee) || fee < 0 || fee > totalCents) {
    throw new Error(
      `A manual order fee must be whole cents from 0 to the total ${totalCents}, got ${fee}`,
    );
  }
  return totalCents;
}

function typedTwiceError(externalOrderId: string, details: AppErrorDetails = {}): AppError {
  return conflictError(
    `Já existe uma venda com o número ${externalOrderId} neste canal. Confira o número do pedido.`,
    details,
  );
}

/**
 * Stops a typed sale the reseller already has: the supplier would get the parcel twice. The
 * orders list shows the store's one, so the message sends the reseller there.
 */
async function assertSaleNotRecorded(write: OrderWrite): Promise<void> {
  const existing = await findOrderBySaleNumber(write.transaction, saleNumberOf(write));
  if (existing === undefined) {
    return;
  }
  const details = { existingOrderId: existing.id };
  if (existing.typedByHand) {
    throw typedTwiceError(write.order.externalOrderId, details);
  }
  throw conflictError(
    "Esta venda já chegou sozinha da sua loja e está em Pedidos. Não precisa registrar de novo.",
    details,
  );
}

/**
 * Records a sale the reseller made on a channel without integration as a paid order of its manual
 * store, so it is forwarded, paid and shipped like a synced one, and reserves its stock.
 *
 * @throws {AppError} `CONFLICT` with `details.existingOrderId` when the reseller already has that
 * number on the same marketplace, typed by hand or brought by a connected store.
 */
export async function recordManualOrder(
  database: Database,
  tenantId: string,
  storeConnectionId: string,
  order: ManualOrder & { billing?: BillingRules | null },
): Promise<UpsertOrderResult> {
  const totalCents = checkedManualTotalCents(order);
  const listingsByExternalId = new Map(
    order.items.map((item): [string, ResolvedListing] => [
      manualListingId(item.supplierProductId),
      {
        listingTargetId: null,
        supplierProductId: item.supplierProductId,
        costCents: item.costCents,
      },
    ]),
  );
  const incoming: IncomingOrder = {
    externalOrderId: order.externalOrderId,
    status: "paid",
    totalCents,
    marketplaceFeeCents: order.marketplaceFeeCents,
    buyerName: order.buyerName,
    orderedAt: order.orderedAt,
    items: order.items.map((item) => ({
      externalListingId: manualListingId(item.supplierProductId),
      title: item.title,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
    })),
  };
  const store = await storeOfOrder(database, storeConnectionId);
  const result = await database.transaction(async (transaction) => {
    const write = {
      transaction,
      tenantId,
      storeConnectionId,
      marketplace: store.marketplace,
      order: incoming,
      listingsByExternalId,
      storeConnectedAt: null,
    };
    await lockSaleNumber(transaction, saleNumberOf(write));
    await assertSaleNotRecorded(write);
    await freeCancelledSaleNumber(transaction, incoming.externalOrderId, storeConnectionId);
    const tenantCreatedAt = await lockBillingTenant(transaction, tenantId);
    if (order.billing != null) {
      await assertBillingSaleAccess(transaction, tenantId, order.billing, tenantCreatedAt);
    }

    const created = await createOrder(write);
    if (created === null) {
      throw typedTwiceError(order.externalOrderId);
    }
    const stockMoves = await applyStockMoves(transaction, created.orderId, "paid");
    await announceOrderChange(write, created, incoming.orderedAt);
    return { ...created, stockMoves };
  });
  const reserved = await reserveOrderShortages(database, result.orderId);
  return { ...result, stockMoves: result.stockMoves + reserved };
}
