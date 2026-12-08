import { conflictError } from "@sellbridge/shared/errors";
import { and, eq, sql, type SQL } from "drizzle-orm";
import type { Database } from "../client.ts";
import { supplierProducts, suppliers } from "../schema/index.ts";
import {
  catalogVisibleTo,
  productListable,
  productOfferedInCatalog,
  supplierActiveForResellers,
  supplierReceivingRuleMet,
} from "./sql/sellable.ts";

/** What a reseller reads opening a closed supplier's page or product by its address. */
export const SUPPLIER_STORE_CLOSED_MESSAGE =
  "Este fornecedor está com a loja fechada por um tempo. Os produtos dele voltam ao Catálogo sozinhos quando ele reabrir; até lá, escolha produtos de outro fornecedor.";

/** The supplier would be shown if its store were open. Needs `suppliers` in the FROM clause. */
async function hiddenOnlyByClosedStore(database: Database, match: SQL): Promise<boolean> {
  const [row] = await database
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(
      and(
        match,
        supplierActiveForResellers(),
        supplierReceivingRuleMet(),
        sql`${suppliers.salesClosedAt} is not null`,
      ),
    )
    .limit(1);
  return row !== undefined;
}

async function throwWhenClosed(database: Database, match: SQL): Promise<void> {
  if (await hiddenOnlyByClosedStore(database, match)) {
    throw conflictError(SUPPLIER_STORE_CLOSED_MESSAGE);
  }
}

/**
 * Turns "not found" into "store closed" when only the closed store hides the supplier.
 *
 * @throws {AppError} CONFLICT with `SUPPLIER_STORE_CLOSED_MESSAGE` when the store is closed.
 */
export async function throwWhenSupplierStoreClosed(
  database: Database,
  supplierId: string,
): Promise<void> {
  await throwWhenClosed(
    database,
    and(eq(suppliers.id, supplierId), catalogVisibleTo()) ?? sql`false`,
  );
}

/**
 * `throwWhenSupplierStoreClosed` for a catalogue product the tenant could otherwise open.
 *
 * @throws {AppError} CONFLICT with `SUPPLIER_STORE_CLOSED_MESSAGE` when the store is closed.
 */
export async function throwWhenProductStoreClosed(
  database: Database,
  productId: string,
  tenantId?: string,
): Promise<void> {
  const productOffered = sql`exists (select 1 from ${supplierProducts} where ${supplierProducts.id} = ${productId} and ${supplierProducts.supplierId} = ${suppliers.id} and ${productOfferedInCatalog()})`;
  await throwWhenClosed(database, and(productOffered, catalogVisibleTo(tenantId)) ?? sql`false`);
}

/**
 * `throwWhenSupplierStoreClosed` for a colour and size grid the tenant could otherwise publish.
 *
 * @throws {AppError} CONFLICT with `SUPPLIER_STORE_CLOSED_MESSAGE` when the store is closed.
 */
export async function throwWhenModelStoreClosed(
  database: Database,
  modelId: string,
  tenantId: string,
): Promise<void> {
  const modelOffered = sql`exists (select 1 from ${supplierProducts} where ${supplierProducts.modelId} = ${modelId} and ${supplierProducts.supplierId} = ${suppliers.id} and ${productListable()})`;
  await throwWhenClosed(database, and(modelOffered, catalogVisibleTo(tenantId)) ?? sql`false`);
}
