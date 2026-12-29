import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";
import { orderAdjustmentTypeEnum, orderItemStockStateEnum, orderStatusEnum } from "./enums.ts";
import { listingTargets } from "./listings.ts";
import { storeConnections } from "./stores.ts";
import { supplierProducts } from "./suppliers.ts";

export const orders = pgTable(
  "orders",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    storeConnectionId: uuid()
      .notNull()
      .references(() => storeConnections.id, { onDelete: "restrict" }),
    externalOrderId: text().notNull(),
    /**
     * The marketplace cart the order was bought in, when the marketplace groups orders that way
     * (Mercado Livre's `pack_id`): every order of a cart ships in one package with one label.
     */
    marketplacePackId: text(),
    status: orderStatusEnum().notNull(),
    totalCents: integer().notNull(),
    marketplaceFeeCents: integer().notNull().default(0),
    /**
     * What the seller paid the marketplace to ship this sale (Mercado Envios on Mercado Livre),
     * read from the shipment's costs; null while the marketplace has not reported it.
     */
    sellerShippingCents: integer(),
    buyerName: text(),
    /**
     * The buyer's shipping address the marketplace sent with the order, encrypted with the token
     * key (`sealShippingAddress` in @sellbridge/marketplaces). Opened only for the reseller's forward
     * form and for developer keys with `buyers:personal`; never logged, exported or sent to the
     * organizations' integrators.
     */
    shippingAddressEnc: text(),
    orderedAt: timestamp({ withTimezone: true }).notNull(),
    /**
     * When the order was first seen as delivered: the marketplaces don't send a delivery date.
     * An order already delivered when first synced takes its order date.
     */
    deliveredAt: timestamp({ withTimezone: true }),
    /**
     * When the order first counted as a sale (see `paidAtFor` in repositories/orders.ts); null
     * while it never did. Monthly money reports date a sale by it, so an order paid after its
     * month ended counts in the month the money came in.
     */
    paidAt: timestamp({ withTimezone: true }),
    /** The account's first 20 confirmed sales retain their slots after refunds or retries. */
    freeSaleSlot: smallint(),
    /**
     * When a paid sale was first seen cancelled or returned (see `reversedAtOfKnownOrder` in
     * shared/domain/sale-date.ts); null for orders never paid or still counting. Monthly money
     * reports take the sale back in the period of this date, so a closed month never changes.
     */
    reversedAt: timestamp({ withTimezone: true }),
    /**
     * When the marketplace said it was reviewing the buyer's return (Shopee's `TO_RETURN`), and
     * when it stopped: the supplier's release delay stands still in between. A review opened again
     * keeps the first start, so the time between the two counts as review too.
     */
    returnReviewStartedAt: timestamp({ withTimezone: true }),
    returnReviewEndedAt: timestamp({ withTimezone: true }),
    /**
     * Since when the buyer's request to cancel waits for the marketplace's decision (Shopee's
     * `IN_CANCEL`); null while there is none. The sale keeps its status meanwhile.
     */
    cancelRequestedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("orders_tenant_ordered_idx").on(table.tenantId, table.orderedAt),
    /** The reports' "cancelled from earlier periods": sales undone in the period. */
    index("orders_tenant_reversed_idx")
      .on(table.tenantId, table.reversedAt)
      .where(sql`${table.reversedAt} is not null`),
    /** The reports' period filter: `saleDate` in repositories/sql/counted-orders.ts. */
    index("orders_tenant_sale_date_idx").on(
      table.tenantId,
      sql`coalesce(${table.paidAt}, ${table.orderedAt})`,
    ),
    uniqueIndex("orders_external_idx").on(table.storeConnectionId, table.externalOrderId),
    uniqueIndex("orders_tenant_free_sale_slot_idx")
      .on(table.tenantId, table.freeSaleSlot)
      .where(sql`${table.freeSaleSlot} is not null`),
    /** The other orders of a cart, for the one-label check. */
    index("orders_store_pack_idx").on(table.storeConnectionId, table.marketplacePackId),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    listingTargetId: uuid().references(() => listingTargets.id, { onDelete: "set null" }),
    supplierProductId: uuid().references(() => supplierProducts.id, { onDelete: "set null" }),
    /**
     * The marketplace's id of the ad this item was sold from ("item" or "item:model" on Shopee),
     * so an ad made outside SellBridge can be linked to a product later; null before 0122.
     */
    externalListingId: text(),
    title: text().notNull(),
    quantity: integer().notNull(),
    unitPriceCents: integer().notNull(),
    unitCostCents: integer().notNull(),
    /** What this item did to the supplier's stock; items sold before reservations are untracked. */
    stockState: orderItemStockStateEnum().notNull().default("pending"),
    /** When the item first came up short of supplier stock; dates the reseller's warning. */
    shortSince: timestamp({ withTimezone: true }),
  },
  (table) => [
    index("order_items_order_idx").on(table.orderId),
    /** Item lookups scoped to the tenant (the financial search by product title). */
    index("order_items_tenant_order_idx").on(table.tenantId, table.orderId),
    /** Units sold per listing ("mais vendidos", daily sales). */
    index("order_items_listing_target_idx").on(table.listingTargetId),
    /** Supplier reputation and reviews: from a page of suppliers to their sold items. */
    index("order_items_supplier_product_idx").on(table.supplierProductId),
    /** Paid items the supplier could not cover: the bell and the operations list look them up. */
    index("order_items_short_idx")
      .on(table.tenantId)
      .where(sql`${table.stockState} = 'short'`),
    /** Linking an outside ad finds the other waiting sales of that ad. */
    index("order_items_unlinked_listing_idx")
      .on(table.tenantId, table.externalListingId)
      .where(sql`${table.supplierProductId} is null`),
    // A zero or negative quantity would hand stock back on a sale (stock-reservations).
    check("order_items_quantity_check", sql`${table.quantity} > 0`),
  ],
);

/**
 * An ad the reseller made directly on the marketplace, tied once to the catalog product it sells,
 * so its orders reach the supplier like those of an ad published here.
 */
export const marketplaceListingLinks = pgTable(
  "marketplace_listing_links",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    storeConnectionId: uuid().notNull(),
    /** Same format as `order_items.external_listing_id`. */
    externalListingId: text().notNull(),
    supplierProductId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    // Named by hand: the generated names pass the 63 characters Postgres keeps.
    foreignKey({
      name: "marketplace_listing_links_store_fk",
      columns: [table.storeConnectionId],
      foreignColumns: [storeConnections.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "marketplace_listing_links_product_fk",
      columns: [table.supplierProductId],
      foreignColumns: [supplierProducts.id],
    }).onDelete("cascade"),
    uniqueIndex("marketplace_listing_links_store_listing_idx").on(
      table.storeConnectionId,
      table.externalListingId,
    ),
    index("marketplace_listing_links_tenant_idx").on(table.tenantId),
    /** The foreign key: deleting a product removes its links. */
    index("marketplace_listing_links_product_idx").on(table.supplierProductId),
  ],
);

/**
 * Each status an order went into, for the order page's progress. Unlike the public API events,
 * which are pruned after their retention window, these rows live as long as the order.
 */
export const orderStatusChanges = pgTable(
  "order_status_changes",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    status: orderStatusEnum().notNull(),
    changedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("order_status_changes_order_idx").on(table.orderId, table.changedAt),
    /** The ERP stock exit sweep reads the orders shipped in the last days. */
    index("order_status_changes_status_idx").on(table.status, table.changedAt),
  ],
);

export const orderAdjustments = pgTable(
  "order_adjustments",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    type: orderAdjustmentTypeEnum().notNull(),
    /** Positive amount; the type defines how it affects profit (see docs/decisions.md). */
    amountCents: integer().notNull(),
    reason: text(),
    /**
     * Set on rows the marketplace sync owns ("refund": the money given back across the order's
     * payments), so a later sync updates that row instead of adding another. Null on rows entered
     * by people, which the sync never touches.
     */
    marketplaceKey: text(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("order_adjustments_order_idx").on(table.orderId),
    uniqueIndex("order_adjustments_marketplace_key_idx").on(table.orderId, table.marketplaceKey),
  ],
);
