import { and, eq, inArray, sql } from "drizzle-orm";
import type { Database, Transaction } from "../client.ts";
import { orderItems, orderShipments, supplierProducts } from "../schema/index.ts";

/** A product whose count the "Sem estoque" mark changed, with the count before, for the undo. */
export interface StockMarkChange {
  productId: string;
  title: string;
  previousStock: number;
  newStock: number;
  /** Its stock follows the supplier's Bling: Bling's next read writes Bling's count back. */
  followsErp: boolean;
}

/** One parcel item the supplier said ran out, with the units still on the shelf. */
export interface UnitsLeft {
  orderItemId: string;
  unitsLeft: number;
}

/** Each chosen item's product, kept to the supplier's own items of this parcel. */
async function chosenProducts(
  transaction: Transaction,
  input: { supplierId: string; shipmentId: string; orderItemIds: readonly string[] },
) {
  const parcelItemIds = sql`(
    select parcel_item ->> 'orderItemId' from ${orderShipments},
      jsonb_array_elements(${orderShipments.items}) parcel_item
    where ${orderShipments.id} = ${input.shipmentId}
      and ${orderShipments.supplierId} = ${input.supplierId}
  )`;
  return await transaction
    .select({ orderItemId: orderItems.id, productId: orderItems.supplierProductId })
    .from(orderItems)
    .where(
      and(
        inArray(orderItems.id, [...input.orderItemIds]),
        sql`${orderItems.id}::text in ${parcelItemIds}`,
      ),
    );
}

/** The count a product takes: Bling's products stop at zero, the rest take the lowest count typed. */
function targetStock(
  product: { productId: string; erpProductId: number | null },
  items: readonly { orderItemId: string; productId: string | null }[],
  unitsByItem: ReadonlyMap<string, number>,
): number {
  if (product.erpProductId !== null) {
    return 0;
  }
  const counts = items
    .filter((item) => item.productId === product.productId)
    .map((item) => unitsByItem.get(item.orderItemId) ?? 0);
  return Math.min(...counts);
}

/**
 * The supplier marked the parcel "Sem estoque": each chosen product takes the count the supplier
 * says is on the shelf now (zero stops the listings), and a product that follows Bling drops to
 * zero until Bling's next read (Guilherme, 21/12/2026). Only the supplier's own products in this
 * parcel move; a product already at its new count stays out.
 */
export async function setParcelProductsStock(
  database: Database,
  input: { supplierId: string; shipmentId: string; items: readonly UnitsLeft[] },
): Promise<StockMarkChange[]> {
  if (input.items.length === 0) {
    return [];
  }
  const unitsByItem = new Map(input.items.map((item) => [item.orderItemId, item.unitsLeft]));
  return await database.transaction(async (transaction) => {
    const items = await chosenProducts(transaction, {
      ...input,
      orderItemIds: [...unitsByItem.keys()],
    });
    const productIds = items.flatMap((item) => (item.productId === null ? [] : [item.productId]));
    if (productIds.length === 0) {
      return [];
    }
    const products = await transaction
      .select({
        productId: supplierProducts.id,
        title: supplierProducts.title,
        previousStock: supplierProducts.stock,
        erpProductId: supplierProducts.erpProductId,
      })
      .from(supplierProducts)
      .where(
        and(
          inArray(supplierProducts.id, productIds),
          eq(supplierProducts.supplierId, input.supplierId),
        ),
      )
      .orderBy(supplierProducts.id)
      .for("update");
    const changes = products
      .map((product) => ({
        productId: product.productId,
        title: product.title,
        previousStock: product.previousStock,
        newStock: targetStock(product, items, unitsByItem),
        followsErp: product.erpProductId !== null,
      }))
      .filter((change) => change.newStock !== change.previousStock);
    await Promise.all(
      changes.map((change) =>
        transaction
          .update(supplierProducts)
          .set({ stock: change.newStock, updatedAt: new Date() })
          .where(eq(supplierProducts.id, change.productId)),
      ),
    );
    return changes;
  });
}

/**
 * Undoes `setParcelProductsStock` right after it: each product gets its count back while it still
 * holds the count the mark wrote, so a count the supplier or Bling wrote meanwhile is never
 * overwritten. Returns the ids restored.
 */
export async function restoreMarkedStock(
  database: Database,
  input: {
    supplierId: string;
    products: readonly { productId: string; previousStock: number; newStock: number }[];
  },
): Promise<string[]> {
  const restored = await Promise.all(
    input.products.map(async (product) => {
      const rows = await database
        .update(supplierProducts)
        .set({ stock: product.previousStock, updatedAt: new Date() })
        .where(
          and(
            eq(supplierProducts.id, product.productId),
            eq(supplierProducts.supplierId, input.supplierId),
            eq(supplierProducts.stock, product.newStock),
          ),
        )
        .returning({ id: supplierProducts.id });
      return rows.map((row) => row.id);
    }),
  );
  return restored.flat();
}
