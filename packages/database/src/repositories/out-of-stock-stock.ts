import { and, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { orderItems, orderShipments, supplierProducts } from "../schema/index.ts";

/** A product the supplier said ran out, with the count it had before, for the undo. */
export interface ZeroedProduct {
  productId: string;
  title: string;
  previousStock: number;
  /** Its stock follows the supplier's Bling: Bling's next read writes Bling's count back. */
  followsErp: boolean;
}

/**
 * The supplier marked the parcel "Sem estoque": the chosen products of the parcel drop to zero,
 * so the listings stop selling and the next sale comes up short instead of reaching a supplier
 * who has nothing (Guilherme, 20/12/2026). Only the supplier's own products that are in this
 * parcel move; the rest of `orderItemIds` is ignored. Products already at zero stay out.
 */
export async function zeroParcelProductsStock(
  database: Database,
  input: { supplierId: string; shipmentId: string; orderItemIds: readonly string[] },
): Promise<ZeroedProduct[]> {
  if (input.orderItemIds.length === 0) {
    return [];
  }
  return await database.transaction(async (transaction) => {
    const parcelItemIds = sql`(
      select parcel_item ->> 'orderItemId' from ${orderShipments},
        jsonb_array_elements(${orderShipments.items}) parcel_item
      where ${orderShipments.id} = ${input.shipmentId}
        and ${orderShipments.supplierId} = ${input.supplierId}
    )`;
    const chosenProductIds = transaction
      .select({ id: orderItems.supplierProductId })
      .from(orderItems)
      .where(
        and(
          inArray(orderItems.id, [...input.orderItemIds]),
          sql`${orderItems.id}::text in ${parcelItemIds}`,
        ),
      );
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
          inArray(supplierProducts.id, chosenProductIds),
          eq(supplierProducts.supplierId, input.supplierId),
          sql`${supplierProducts.stock} > 0`,
        ),
      )
      .orderBy(supplierProducts.id)
      .for("update");
    if (products.length === 0) {
      return [];
    }
    await transaction
      .update(supplierProducts)
      .set({ stock: 0, updatedAt: new Date() })
      .where(
        inArray(
          supplierProducts.id,
          products.map((product) => product.productId),
        ),
      );
    return products.map((product) => ({
      productId: product.productId,
      title: product.title,
      previousStock: product.previousStock,
      followsErp: product.erpProductId !== null,
    }));
  });
}

/**
 * Undoes `zeroParcelProductsStock` right after it: each product gets its count back while it is
 * still at zero, so a count the supplier or Bling wrote meanwhile is never overwritten. Returns
 * the ids restored.
 */
export async function restoreZeroedStock(
  database: Database,
  input: {
    supplierId: string;
    products: readonly { productId: string; previousStock: number }[];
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
            eq(supplierProducts.stock, 0),
          ),
        )
        .returning({ id: supplierProducts.id });
      return rows.map((row) => row.id);
    }),
  );
  return restored.flat();
}
