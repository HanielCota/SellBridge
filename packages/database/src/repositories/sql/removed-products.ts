import { type AnyColumn, isNotNull, isNull } from "drizzle-orm";
import { supplierProducts } from "../../schema/index.ts";

/**
 * Products the team deleted but kept, because orders or listings point to them. Every list of a
 * supplier's catalog leaves them out; only the team's "Excluídos" shows them.
 */
export function notRemoved(products: { readonly removedAt: AnyColumn } = supplierProducts) {
  return isNull(products.removedAt);
}

export function isRemoved(products: { readonly removedAt: AnyColumn } = supplierProducts) {
  return isNotNull(products.removedAt);
}
