import {
  foreignKey,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";
import { supplierProducts } from "./suppliers.ts";

/**
 * The Shopee category a reseller picked for a product Shopee suggested none for. Every later
 * Shopee publication of that product by the same reseller goes in it (decision of 08/12/2026).
 */
export const shopeeProductCategories = pgTable(
  "shopee_product_categories",
  {
    tenantId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    supplierProductId: uuid().notNull(),
    /** Shopee's leaf category id, the same on every Brazilian shop. */
    categoryId: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({
      name: "shopee_product_categories_pk",
      columns: [table.tenantId, table.supplierProductId],
    }),
    // Named by hand: the generated name passes the 63 characters Postgres keeps.
    foreignKey({
      name: "shopee_product_categories_product_fk",
      columns: [table.supplierProductId],
      foreignColumns: [supplierProducts.id],
    }).onDelete("cascade"),
  ],
);
