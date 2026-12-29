import { createFulfillmentParcels } from "./create-fulfillment-parcels.ts";
import { syncOrderFromShipments } from "./fulfillment-status.ts";
import { linkFieldsFor } from "./shipment-link-fields.ts";
import { resellerShipmentInvoices } from "./shipment-invoices.ts";
import { resellerSaleInvoicesOf } from "./shipment-reseller-invoices.ts";
import * as timing from "./shipment-timing.ts";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  notExists,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { conflictError, notFoundError, validationError } from "@sellbridge/shared/errors";
import { HOLD_REFUSALS } from "@sellbridge/shared/receiving-rules";
import {
  forwardNeedsResellerLabel,
  RESELLER_LABEL_REQUIRED,
} from "@sellbridge/shared/reseller-label-file";
import {
  outOfStockCancelAt,
  REFORWARD_BLOCK_MESSAGES,
  reforwardBlockFor,
} from "@sellbridge/shared/shipment-payments";
import type { ShipmentTiming } from "@sellbridge/shared/shipment-delay";
import {
  DISPATCHED_FULFILLMENT_STATUSES,
  DELIVERY_CONFIRMED_BY,
  FULFILLMENT_NEXT,
  type FulfillmentStatus,
  deliveryAddressSchemaFor,
  type forwardOrderSchema,
  SETTLED_FULFILLMENT_STATUSES,
  SHIPMENT_ACTORS,
  type ShipmentOperator,
  type operationsSearchSchema,
  type shipmentUpdateSchema,
  SHIPMENT_EVENTS_FULL,
  SHIPMENT_EVENTS_LIMIT,
  trackingCodeCorrectionNote,
} from "@sellbridge/shared/schemas";
import type { z } from "zod";
import type { Database, Transaction } from "../client.ts";
import {
  marketplaceClaims,
  orderItems,
  orders,
  orderShipments,
  shipmentEvents,
  shipmentPayments,
  storeConnections,
  supplierProducts,
  suppliers,
} from "../schema/index.ts";
import {
  type ResellerLabelUpload,
  resellerLabelFormatSql,
  resellerLabelReplacedAtSql,
} from "./shipment-label-files.ts";
import { containsPattern } from "./sql/search-pattern.ts";
import { type ForwardActor, supplierGroups } from "./supplier-groups.ts";
import { hashSupplierToken, issueSupplierLink } from "./supplier-link.ts";
import {
  parcelCostCents,
  supplierPaymentDue,
  supplierPaymentToMake,
} from "./supplier-payments-due.ts";

/** The operations list's filters; dates are already resolved to Brazil calendar days. */
export interface OperationalSearch {
  query: string;
  stage: z.infer<typeof operationsSearchSchema>["stage"];
  page: number;
  store?: string | undefined;
  /** Sale dates from (inclusive) and before (exclusive). */
  orderedFrom?: Date | undefined;
  orderedTo?: Date | undefined;
}

function operationalFilter(database: Database, tenantId: string, search: OperationalSearch) {
  const shipmentMatch = and(
    eq(orderShipments.orderId, orders.id),
    eq(orderShipments.tenantId, tenantId),
  );
  const stage = search.stage;
  const stageFilter =
    stage === "all"
      ? undefined
      : stage === "unforwarded"
        ? and(
            eq(orders.status, "paid"),
            isNull(orders.cancelRequestedAt),
            notExists(
              database.select({ id: orderShipments.id }).from(orderShipments).where(shipmentMatch),
            ),
          )
        : exists(
            database
              .select({ id: orderShipments.id })
              .from(orderShipments)
              .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
              .where(
                and(
                  shipmentMatch,
                  stage === "payment_due"
                    ? supplierPaymentToMake()
                    : eq(orderShipments.status, stage),
                ),
              ),
          );
  const term = containsPattern(search.query);
  return and(
    eq(orders.tenantId, tenantId),
    stageFilter,
    search.query
      ? or(ilike(orders.externalOrderId, term), ilike(orders.buyerName, term))
      : undefined,
    search.store ? eq(orders.storeConnectionId, search.store) : undefined,
    search.orderedFrom ? gte(orders.orderedAt, search.orderedFrom) : undefined,
    search.orderedTo ? lt(orders.orderedAt, search.orderedTo) : undefined,
  );
}

async function operationalShipments(database: Database, tenantId: string, ids: string[]) {
  return ids.length
    ? await database
        .select({
          id: orderShipments.id,
          orderId: orderShipments.orderId,
          supplierId: orderShipments.supplierId,
          // Use the parcel quantities and persisted order costs, just as checkout does.
          hasPayableAmount: sql<boolean>`${parcelCostCents} > 0`,
          supplierName: suppliers.name,
          catalogKind: suppliers.catalogKind,
          trackingCode: orderShipments.trackingCode,
          ...timing.shipmentTimingColumns,
        })
        .from(orderShipments)
        .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
        .where(and(eq(orderShipments.tenantId, tenantId), inArray(orderShipments.orderId, ids)))
    : [];
}

const OPERATIONS_PAGE_SIZE = 20;

async function countOperationalOrders(database: Database, filter: SQL | undefined) {
  const [row] = await database
    .select({ total: sql<number>`count(*)::int` })
    .from(orders)
    .where(filter);
  return row?.total ?? 0;
}

async function operationalOrderRows(database: Database, filter: SQL | undefined, page: number) {
  return database
    .select({
      id: orders.id,
      externalOrderId: orders.externalOrderId,
      status: orders.status,
      buyerName: orders.buyerName,
      orderedAt: orders.orderedAt,
      storeName: storeConnections.shopName,
      /** An item is short of supplier stock (the reseller has to sort it out). */
      stockShort: sql<boolean>`exists (select 1 from ${orderItems} where ${orderItems.orderId} = ${orders.id} and ${orderItems.stockState} = 'short')`,
      // Matches the partial index `marketplace_claims_open_idx`.
      openClaim: sql<boolean>`exists (select 1 from ${marketplaceClaims} where ${marketplaceClaims.tenantId} = ${orders.tenantId} and ${marketplaceClaims.orderId} = ${orders.id} and ${marketplaceClaims.status} = 'opened')`,
      /** The first item's title (by name, like the order page) and how many items there are. */
      firstItemTitle: sql<
        string | null
      >`(select ${orderItems.title} from ${orderItems} where ${orderItems.orderId} = ${orders.id} order by ${orderItems.title} limit 1)`,
      itemCount: sql<number>`(select count(*)::int from ${orderItems} where ${orderItems.orderId} = ${orders.id})`,
      /** Every item is the reseller's own stock: there is no supplier to send it to. */
      ownItemsOnly: sql<boolean>`not exists (select 1 from ${orderItems} left join ${supplierProducts} on ${supplierProducts.id} = ${orderItems.supplierProductId} left join ${suppliers} on ${suppliers.id} = ${supplierProducts.supplierId} where ${orderItems.orderId} = ${orders.id} and coalesce(${suppliers.catalogKind}::text, '') <> 'seller')`,
    })
    .from(orders)
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(filter)
    .orderBy(desc(orders.orderedAt), asc(orders.id))
    .limit(OPERATIONS_PAGE_SIZE)
    .offset((page - 1) * OPERATIONS_PAGE_SIZE);
}

export async function listOperationalOrders(
  database: Database,
  tenantId: string,
  search: OperationalSearch,
) {
  const filter = operationalFilter(database, tenantId, search);
  const total = await countOperationalOrders(database, filter);
  const totalPages = Math.ceil(total / OPERATIONS_PAGE_SIZE);
  // The page lives in the address: after a forward or a shared link it can point past the end.
  // The last page with orders is shown then, never an empty list without a pager.
  const page = Math.min(search.page, Math.max(1, totalPages));
  const now = new Date();
  const rows = await operationalOrderRows(database, filter, page);
  const shipments = await operationalShipments(
    database,
    tenantId,
    rows.map((row) => row.id),
  );
  return {
    items: rows.map((row) => ({
      ...row,
      shipments: shipments
        .filter((shipment) => shipment.orderId === row.id)
        .map((shipment) => timing.withShipmentDelay(shipment, now)),
    })),
    page,
    total,
    totalPages,
  };
}

async function eventsForShipments(database: Database, ids: string[]) {
  return ids.length
    ? await database
        .select()
        .from(shipmentEvents)
        .where(inArray(shipmentEvents.shipmentId, ids))
        .orderBy(asc(shipmentEvents.createdAt), asc(shipmentEvents.id))
    : [];
}

function fulfillmentItems(database: Database, tenantId: string, orderId: string) {
  return database
    .select({
      id: orderItems.id,
      title: orderItems.title,
      quantity: orderItems.quantity,
      /** What the supplier charges for one unit: the reseller pays it after forwarding. */
      unitCostCents: orderItems.unitCostCents,
      supplierId: suppliers.id,
      supplierName: suppliers.name,
      catalogKind: suppliers.catalogKind,
      supplierActive: suppliers.active,
      sku: supplierProducts.sku,
      /** The marketplace sent the ad id: linking the item also ties the ad's next sales. */
      adKnown: sql<boolean>`${orderItems.externalListingId} is not null`,
    })
    .from(orderItems)
    .leftJoin(supplierProducts, eq(supplierProducts.id, orderItems.supplierProductId))
    .leftJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
    .where(and(eq(orderItems.orderId, orderId), eq(orderItems.tenantId, tenantId)));
}

/** The order's parcels for the operations dialog and the order page, oldest first. */
function detailShipments(database: Database, tenantId: string, orderId: string) {
  return database
    .select({
      id: orderShipments.id,
      supplierId: orderShipments.supplierId,
      supplierName: suppliers.name,
      catalogKind: suppliers.catalogKind,
      /** The supplier works from its panel: the reseller shares no link with it. */
      supplierHasPanel: sql<boolean>`${suppliers.organizationId} is not null`,
      address: orderShipments.address,
      items: orderShipments.items,
      notes: orderShipments.notes,
      carrier: orderShipments.carrier,
      trackingCode: orderShipments.trackingCode,
      trackingUrl: orderShipments.trackingUrl,
      trackedAt: orderShipments.trackedAt,
      ...timing.shipmentTimingColumns,
      preparationHold: timing.preparationHold,
      paymentDue: sql<boolean>`${supplierPaymentDue()}`,
      paidAt: timing.approvedPaymentAt,
      /** The marketplace's own date, the one the out-of-stock cancellation reads. */
      marketplaceDispatchDeadlineAt: orderShipments.dispatchDeadlineAt,
      updatedAt: orderShipments.updatedAt,
      supplierTokenExpiresAt: orderShipments.supplierTokenExpiresAt,
      /** The file the reseller sent for a sale typed by hand; null while there is none. */
      resellerLabelFormat: resellerLabelFormatSql,
      labelPrintCount: orderShipments.labelPrintCount,
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(and(eq(orderShipments.orderId, orderId), eq(orderShipments.tenantId, tenantId)))
    .orderBy(asc(orderShipments.createdAt));
}

/**
 * When SellBridge cancels the parcel if it stays out of stock, read as the cancellation sweep
 * reads it; null while unpaid, since only a paid parcel is cancelled.
 */
function outOfStockCancelMoment(
  shipment: ShipmentTiming & { paidAt: Date | null; marketplaceDispatchDeadlineAt: Date | null },
): Date | null {
  if (shipment.paidAt === null) {
    return null;
  }
  return outOfStockCancelAt(
    { ...shipment, dispatchDeadlineAt: shipment.marketplaceDispatchDeadlineAt },
    shipment.paidAt,
  );
}

/** The store the order came from, still the tenant's. */
async function orderStore(database: Database, tenantId: string, storeConnectionId: string) {
  const [store] = await database
    .select({ marketplace: storeConnections.marketplace, manualSale: storeConnections.manual })
    .from(storeConnections)
    .where(
      and(eq(storeConnections.id, storeConnectionId), eq(storeConnections.tenantId, tenantId)),
    );
  if (store === undefined) {
    throw notFoundError(
      "Loja do pedido não encontrada. Confira em Lojas se ela continua conectada.",
    );
  }
  return store;
}

export async function getFulfillmentDetail(database: Database, tenantId: string, orderId: string) {
  const [order] = await database
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.tenantId, tenantId)));
  if (!order)
    throw notFoundError(
      "Pedido não encontrado. Atualize a página e abra o pedido de novo pela lista.",
    );
  const [items, shipments, store] = await Promise.all([
    fulfillmentItems(database, tenantId, orderId),
    detailShipments(database, tenantId, orderId),
    orderStore(database, tenantId, order.storeConnectionId),
  ]);
  const shipmentIds = shipments.map((row) => row.id);
  const [events, invoices, purchaseInvoices, resellerNotes] = await Promise.all([
    eventsForShipments(database, shipmentIds),
    resellerShipmentInvoices(database, shipmentIds),
    resellerShipmentInvoices(database, shipmentIds, "sale"),
    resellerSaleInvoicesOf(database, tenantId, shipmentIds),
  ]);
  return {
    order: {
      id: order.id,
      externalOrderId: order.externalOrderId,
      status: order.status,
      /** Since when the buyer's request to cancel waits for the marketplace; null without one. */
      cancelRequestedAt: order.cancelRequestedAt,
      buyerName: order.buyerName,
      // The money of the sale, for the loss the forward form warns about.
      totalCents: order.totalCents,
      marketplaceFeeCents: order.marketplaceFeeCents,
      sellerShippingCents: order.sellerShippingCents,
      marketplace: store.marketplace,
      /** Typed in by hand: no connected store holds its label. */
      manualSale: store.manualSale,
      /** Encrypted; the web app opens it for the forward form only (never sent as is). */
      shippingAddressEnc: order.shippingAddressEnc,
    },
    items,
    shipments: shipments.map(({ paidAt, marketplaceDispatchDeadlineAt, ...shipment }) => ({
      ...timing.withShipmentDelay(shipment, new Date()),
      outOfStockCancelAt: outOfStockCancelMoment({
        ...shipment,
        paidAt,
        marketplaceDispatchDeadlineAt,
      }),
      events: events.filter((event) => event.shipmentId === shipment.id),
      /** The NF-e in the box (direct, or the remessa), from its first step. */
      invoice: invoices.get(shipment.id) ?? null,
      /** In venda à ordem, the supplier's sale to the reseller: the reseller's purchase note. */
      purchaseInvoice: purchaseInvoices.get(shipment.id) ?? null,
      /** In venda à ordem, the reseller's own sale note to the buyer; null in the other model. */
      resellerNote: resellerNotes.get(shipment.id) ?? null,
    })),
  };
}

/**
 * Lock the order before grouping items; retries cannot dispatch the same items twice. A paid order
 * always reaches its suppliers: the buyer already paid, so the plan only gates new sales.
 */
export async function forwardOrder(
  database: Database,
  tenantId: string,
  input: z.infer<typeof forwardOrderSchema> & {
    actor?: ForwardActor;
    label?: ResellerLabelUpload | null;
  },
) {
  return database.transaction(async (transaction) => {
    const [order] = await transaction
      .select()
      .from(orders)
      .where(and(eq(orders.id, input.orderId), eq(orders.tenantId, tenantId)))
      .for("update");
    if (!order)
      throw notFoundError(
        "Pedido não encontrado. Atualize a página e abra o pedido de novo pela lista.",
      );
    if (order.status !== "paid") throw conflictError("Só dá para encaminhar pedido pago.");
    // Read again under the lock: the request may arrive while SellBridge forwards on its own.
    if (input.actor === "sellbridge" && order.cancelRequestedAt !== null)
      throw conflictError(HOLD_REFUSALS.buyer_cancel_request);
    const existing = await transaction
      .select({ id: orderShipments.id })
      .from(orderShipments)
      .where(eq(orderShipments.orderId, order.id));
    if (existing.length) throw conflictError("Este pedido já foi encaminhado");
    const [store] = await transaction
      .select({ marketplace: storeConnections.marketplace, manualSale: storeConnections.manual })
      .from(storeConnections)
      .where(eq(storeConnections.id, order.storeConnectionId));
    refuseAddressOfOtherMarketplaces(store?.marketplace ?? null, input.address);

    const grouped = await supplierGroups(transaction, tenantId, order.id);
    return createFulfillmentParcels(
      {
        transaction,
        tenantId,
        orderId: order.id,
        address: input.address,
        notes: input.notes,
        actor: input.actor ?? "reseller",
        label: forwardLabel(store, grouped, input.label ?? null),
      },
      grouped,
    );
  });
}

/** The label to keep with the parcel; refuses a typed sale that needs one and came without it. */
function forwardLabel(
  store: { marketplace: string; manualSale: boolean } | undefined,
  groups: Awaited<ReturnType<typeof supplierGroups>>,
  label: ResellerLabelUpload | null,
): ResellerLabelUpload | null {
  const catalogKinds = [...groups.values()].flatMap((lines) =>
    lines[0] === undefined ? [] : [lines[0].catalogKind],
  );
  if (store === undefined || !forwardNeedsResellerLabel({ ...store, catalogKinds })) {
    return null;
  }
  if (label === null) throw validationError(RESELLER_LABEL_REQUIRED);
  return label;
}

/** Only a Shopee order may go without a district: the request schema lets it through for all. */
function refuseAddressOfOtherMarketplaces(
  marketplace: string | null,
  address: z.infer<typeof forwardOrderSchema>["address"],
): void {
  const parsed = deliveryAddressSchemaFor(marketplace).safeParse(address);
  if (parsed.success) return;
  throw validationError(parsed.error.issues[0]?.message ?? "Confira o endereço de entrega");
}

/**
 * Sends a cancelled parcel to its supplier again: same items and address, a new link (the old
 * one stops working), and a fresh start at "forwarded". The cancellation stays in its history.
 */
export async function reforwardShipment(database: Database, tenantId: string, shipmentId: string) {
  return database.transaction(async (transaction) => {
    const [candidate] = await transaction
      .select({ orderId: orderShipments.orderId })
      .from(orderShipments)
      .where(
        and(
          eq(orderShipments.id, shipmentId),
          eq(orderShipments.tenantId, tenantId),
          publicShipmentSource(),
        ),
      );
    if (!candidate)
      throw notFoundError("Envio não encontrado. Atualize a página do pedido e tente de novo.");
    // The order first, like every other fulfillment write.
    const [order] = await transaction
      .select({ status: orders.status })
      .from(orders)
      .where(and(eq(orders.id, candidate.orderId), eq(orders.tenantId, tenantId)))
      .for("update");
    if (order?.status !== "paid")
      throw conflictError("Só dá para encaminhar de novo um pedido pago.");
    const link = issueSupplierLink();
    const [shipment] = await transaction
      .update(orderShipments)
      .set({
        status: "forwarded",
        supplierTokenHash: link.hash,
        supplierTokenExpiresAt: link.expiresAt,
        // A new round: its times start over.
        dispatchHeldSeconds: 0,
        acceptHeldSeconds: 0,
        postingReleasedAt: null,
        updatedAt: new Date(),
      })
      .where(and(eq(orderShipments.id, shipmentId), eq(orderShipments.status, "cancelled")))
      .returning({ id: orderShipments.id, supplierId: orderShipments.supplierId });
    if (!shipment) throw conflictError("Só um envio cancelado pode ser reencaminhado");
    await assertPaymentAllowsReforward(transaction, shipmentId);
    // The same rule as the first forward: a supplier turned off by the admin gets no new parcel.
    const [supplier] = await transaction
      .select({ active: suppliers.active, organizationId: suppliers.organizationId })
      .from(suppliers)
      .where(eq(suppliers.id, shipment.supplierId));
    if (!supplier?.active)
      throw conflictError("Este fornecedor foi desativado e não recebe mais pedidos");
    await transaction.insert(shipmentEvents).values({
      shipmentId,
      status: "forwarded",
      actor: SHIPMENT_ACTORS.reseller,
      note:
        supplier.organizationId === null
          ? "Reencaminhado ao fornecedor. Compartilhe o novo link com ele."
          : "Reencaminhado ao fornecedor. Ele vê o pedido no painel.",
    });
    return { shipmentId, supplierId: shipment.supplierId, token: link.token };
  });
}

/**
 * A paid parcel that was cancelled owes its money back to the reseller: sent to the supplier again,
 * it would wait for a payment the reseller can no longer make. Throws inside the re-forward, so
 * the parcel stays cancelled.
 */
async function assertPaymentAllowsReforward(transaction: Transaction, shipmentId: string) {
  const [payment] = await transaction
    .select({
      status: shipmentPayments.status,
      refundRequestedAt: shipmentPayments.refundRequestedAt,
      refundFailedAt: shipmentPayments.refundFailedAt,
      refundHeldAt: shipmentPayments.refundHeldAt,
      releasedAt: shipmentPayments.releasedAt,
      escrowStatus: shipmentPayments.escrowStatus,
      teamDecision: shipmentPayments.teamDecision,
    })
    .from(shipmentPayments)
    .where(eq(shipmentPayments.shipmentId, shipmentId));
  const block = reforwardBlockFor(payment ?? null);
  if (block !== null) throw conflictError(REFORWARD_BLOCK_MESSAGES[block]);
}

/**
 * Parcels an order link still opens: a directory supplier the team runs for them. A supplier with
 * its own panel works from there, so its links no longer open the parcel.
 */
function linkShipmentSource() {
  return sql`exists (select 1 from ${suppliers} where ${suppliers.id} = ${orderShipments.supplierId}
    and ${suppliers.catalogKind} = 'supplier' and ${suppliers.organizationId} is null)`;
}

function publicShipmentSource() {
  return sql`exists (select 1 from ${suppliers} where ${suppliers.id} = ${orderShipments.supplierId}
    and ${suppliers.catalogKind} = 'supplier')`;
}

export async function rotateSupplierLink(database: Database, tenantId: string, shipmentId: string) {
  const link = issueSupplierLink();
  const [shipment] = await database
    .update(orderShipments)
    .set({ supplierTokenHash: link.hash, supplierTokenExpiresAt: link.expiresAt })
    .where(
      and(
        eq(orderShipments.id, shipmentId),
        eq(orderShipments.tenantId, tenantId),
        linkShipmentSource(),
        inArray(orderShipments.status, ["forwarded", "accepted", "picking", "ready", "shipped"]),
      ),
    )
    .returning({ id: orderShipments.id });
  if (!shipment)
    throw notFoundError(
      "Este envio não aceita mais link novo. Atualize a página do pedido; se ele foi cancelado, use Reencaminhar ao fornecedor.",
    );
  return { shipmentId, token: link.token };
}

export async function revokeSupplierLink(database: Database, tenantId: string, shipmentId: string) {
  const [shipment] = await database
    .update(orderShipments)
    .set({ supplierTokenHash: null, supplierTokenExpiresAt: null })
    .where(and(eq(orderShipments.id, shipmentId), eq(orderShipments.tenantId, tenantId)))
    .returning({ id: orderShipments.id });
  if (!shipment)
    throw notFoundError("Envio não encontrado. Atualize a página do pedido e tente de novo.");
}

/**
 * The order an unexpired link points to when its supplier now works from the panel, or null.
 * Only the order number: the parcel itself opens in the panel, after the sign-in.
 */
export async function findPanelOrderOfLink(
  database: Database,
  token: string,
): Promise<{ externalOrderId: string } | null> {
  const [row] = await database
    .select({ externalOrderId: orders.externalOrderId })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        eq(suppliers.catalogKind, "supplier"),
        isNotNull(suppliers.organizationId),
        eq(orderShipments.supplierTokenHash, hashSupplierToken(token)),
        gt(orderShipments.supplierTokenExpiresAt, new Date()),
      ),
    );
  return row ?? null;
}

export async function getSupplierShipment(database: Database, token: string) {
  const [row] = await database
    .select({
      shipment: orderShipments,
      externalOrderId: orders.externalOrderId,
      orderStatus: orders.status,
      marketplace: storeConnections.marketplace,
      manualSale: storeConnections.manual,
      resellerLabelFormat: resellerLabelFormatSql,
      resellerLabelReplacedAt: resellerLabelReplacedAtSql,
      supplierName: suppliers.name,
      catalogKind: suppliers.catalogKind,
      preparationHold: timing.preparationHold,
      dispatchDeadlineAt: timing.effectiveDispatchDeadlineAt,
      ...timing.supplierTimingColumns,
    })
    .from(orderShipments)
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(
      and(
        linkShipmentSource(),
        eq(orderShipments.supplierTokenHash, hashSupplierToken(token)),
        gt(orderShipments.supplierTokenExpiresAt, new Date()),
      ),
    );
  if (!row) throw notFoundError("Este link não vale mais. Peça um link novo ao revendedor.");
  const {
    supplierTokenHash: _hash,
    supplierTokenExpiresAt: _expiry,
    buyerTokenHash: _buyerHash,
    tenantId: _tenant,
    ...storedShipment
  } = row.shipment;
  const shipment = { ...storedShipment, dispatchDeadlineAt: row.dispatchDeadlineAt };
  const events = await database
    .select()
    .from(shipmentEvents)
    .where(eq(shipmentEvents.shipmentId, shipment.id))
    .orderBy(asc(shipmentEvents.createdAt));
  // The buyer's address serves the delivery only: once the parcel is settled or the order is
  // cancelled or returned, the link still shows what happened, but no longer where it went.
  const over =
    SETTLED_FULFILLMENT_STATUSES.includes(shipment.status) ||
    ["cancelled", "returned"].includes(row.orderStatus);
  return {
    ...shipment,
    address: over ? null : shipment.address,
    externalOrderId: row.externalOrderId,
    orderStatus: row.orderStatus,
    preparationHold: row.preparationHold,
    marketplace: row.marketplace,
    manualSale: row.manualSale,
    resellerLabelFormat: row.resellerLabelFormat,
    resellerLabelReplacedAt: row.resellerLabelReplacedAt,
    supplierName: row.supplierName,
    ...timing.supplierDeadlines(shipment, row),
    events,
  };
}

/**
 * History rows one parcel may hold. Steps are few (one per stage), but occurrences can be posted
 * again and again through a supplier link that anyone holding it can call: without a ceiling, a
 * script could bloat the history every page of the order loads in full.
 */
export const MAX_SHIPMENT_EVENTS = SHIPMENT_EVENTS_LIMIT;

async function assertRoomForNote(transaction: Transaction, shipmentId: string) {
  const [row] = await transaction
    .select({ events: count() })
    .from(shipmentEvents)
    .where(eq(shipmentEvents.shipmentId, shipmentId));
  if ((row?.events ?? 0) >= MAX_SHIPMENT_EVENTS) {
    throw conflictError(SHIPMENT_EVENTS_FULL);
  }
}

/** The supplier's "Pronto" skips separating: since auto-accept it is no step of its own. */
function isReadyFromAccept(current: FulfillmentStatus, next: FulfillmentStatus): boolean {
  return current === "accepted" && next === "ready";
}

async function writeShipmentStatus(
  transaction: Transaction,
  shipment: typeof orderShipments.$inferSelect,
  input: z.infer<typeof shipmentUpdateSchema>,
  by: ShipmentOperator,
) {
  // A delivery the supplier declares about itself is not proof: it releases the reseller's review
  // and, later, the supplier's payment. Only the marketplace or the reseller confirms it.
  if (by === "supplier" && input.status === "delivered") throw conflictError(DELIVERY_CONFIRMED_BY);
  if (
    input.status !== shipment.status &&
    FULFILLMENT_NEXT[shipment.status] !== input.status &&
    !isReadyFromAccept(shipment.status, input.status) &&
    !(
      input.status === "cancelled" &&
      !DISPATCHED_FULFILLMENT_STATUSES.includes(shipment.status) &&
      shipment.status !== "cancelled"
    )
  ) {
    throw conflictError(
      "Etapa inválida. Atualize o pedido e siga a sequência de preparação e envio.",
    );
  }
  if (SETTLED_FULFILLMENT_STATUSES.includes(shipment.status))
    throw conflictError("Este envio já foi encerrado");
  const correctsCode = correctsTrackingCode(shipment, input);
  if (input.status === shipment.status && !input.note && !correctsCode)
    throw conflictError("Informe uma ocorrência ou avance a etapa");
  if (input.status === shipment.status) await assertRoomForNote(transaction, shipment.id);
  const shipsNow = input.status === "shipped" && shipment.status !== "shipped";
  if (shipsNow && (!input.carrier || !input.trackingCode))
    throw validationError("Informe transportadora e código de rastreio");
  await transaction
    .update(orderShipments)
    .set({
      status: input.status,
      updatedAt: new Date(),
      ...linkFieldsFor(input.status),
      // Written when the parcel ships, or when an occurrence brings them; never blanked.
      ...(shipsNow || (input.status === "shipped" && input.carrier && input.trackingCode)
        ? {
            carrier: input.carrier,
            trackingCode: input.trackingCode,
            trackingUrl: input.trackingUrl || null,
          }
        : {}),
    })
    .where(eq(orderShipments.id, shipment.id));
  await transaction.insert(shipmentEvents).values({
    shipmentId: shipment.id,
    status: input.status,
    actor: SHIPMENT_ACTORS[by],
    // The old code goes into the history: whoever copied it before must know it changed.
    note:
      correctsCode && shipment.trackingCode !== null
        ? trackingCodeCorrectionNote(shipment.trackingCode, input.trackingCode, input.note)
        : input.note,
  });
}

/** A sent parcel whose carrier and code come again with a different code: a correction. */
function correctsTrackingCode(
  shipment: typeof orderShipments.$inferSelect,
  input: z.infer<typeof shipmentUpdateSchema>,
): boolean {
  return (
    shipment.status === "shipped" &&
    input.status === "shipped" &&
    input.carrier !== "" &&
    input.trackingCode !== "" &&
    shipment.trackingCode !== null &&
    shipment.trackingCode !== input.trackingCode
  );
}

/**
 * Who may write a shipment: the reseller (its tenant), the supplier by its link token, or the
 * supplier signed in to its panel (its id). Only the tenant writes as the reseller.
 */
export type ShipmentAccess = { tenantId: string } | { token: string } | { supplierId: string };

function shipmentAccessFilter(access: ShipmentAccess) {
  if ("tenantId" in access) {
    return eq(orderShipments.tenantId, access.tenantId);
  }
  if ("supplierId" in access) {
    return and(eq(orderShipments.supplierId, access.supplierId), publicShipmentSource());
  }
  return and(
    linkShipmentSource(),
    eq(orderShipments.supplierTokenHash, hashSupplierToken(access.token)),
    gt(orderShipments.supplierTokenExpiresAt, new Date()),
  );
}

/** Steps that prepare or ship a parcel: the ones a parcel waiting for the account or the payment may not take. */
const PREPARING_STATUSES: ReadonlySet<string> = new Set([
  "accepted",
  "picking",
  "ready",
  "shipped",
]);

/**
 * Refuses moving a parcel forward while it waits for the supplier's receiving account or the
 * reseller's payment. A note on the same step and a cancellation still go through.
 */
async function assertPreparationReleased(
  transaction: Transaction,
  shipment: { id: string; status: string },
  nextStatus: string,
): Promise<void> {
  if (nextStatus === shipment.status || !PREPARING_STATUSES.has(nextStatus)) {
    return;
  }
  const hold =
    nextStatus === "shipped"
      ? await timing.findShippingHold(transaction, shipment.id)
      : await timing.findPreparationHold(transaction, shipment.id);
  if (hold !== null) {
    throw conflictError(HOLD_REFUSALS[hold]);
  }
}

/**
 * All writes lock the parent order first, so separate supplier parcels cannot race. With
 * `keepIfDispatched`, a parcel that already left keeps its carrier, code and history.
 */
export async function updateShipment(
  database: Database,
  input: z.infer<typeof shipmentUpdateSchema>,
  access: ShipmentAccess,
  options: { keepIfDispatched?: boolean } = {},
) {
  return database.transaction(async (transaction) => {
    const accessFilter = shipmentAccessFilter(access);
    const [candidate] = await transaction
      .select()
      .from(orderShipments)
      .where(and(eq(orderShipments.id, input.shipmentId), accessFilter));
    if (!candidate)
      throw notFoundError("Envio não encontrado. Atualize a página do pedido e tente de novo.");
    const [order] = await transaction
      .select()
      .from(orders)
      .where(and(eq(orders.id, candidate.orderId), eq(orders.tenantId, candidate.tenantId)))
      .for("update");
    if (!order)
      throw notFoundError(
        "Pedido não encontrado. Atualize a página e abra o pedido de novo pela lista.",
      );
    if (["cancelled", "returned", "pending"].includes(order.status) && input.status !== "cancelled")
      throw conflictError("O pedido não está liberado para envio");
    const [shipment] = await transaction
      .select()
      .from(orderShipments)
      .where(and(eq(orderShipments.id, candidate.id), accessFilter))
      .for("update");
    if (!shipment) throw notFoundError("Link revogado ou expirado");
    if (
      options.keepIfDispatched === true &&
      DISPATCHED_FULFILLMENT_STATUSES.includes(shipment.status)
    ) {
      return { statusChanged: false };
    }
    await assertPreparationReleased(transaction, shipment, input.status);
    await writeShipmentStatus(
      transaction,
      shipment,
      input,
      "tenantId" in access ? "reseller" : "supplier",
    );
    await syncOrderFromShipments(transaction, order);
    // An occurrence note keeps the step: nothing moved, so no stock to push.
    return { statusChanged: input.status !== shipment.status };
  });
}

export {
  applyMarketplaceShipment,
  listShipmentsToTrack,
  listTrackableStoreOrders,
  recordStoreShipmentNotice,
  touchShipmentTracking,
} from "./marketplace-shipment-tracking.ts";
