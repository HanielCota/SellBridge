import {
  restoreMarkedStock,
  setParcelProductsStock,
  type StockMarkChange,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import type {
  MarkOutOfStockInput,
  UndoOutOfStockInput,
} from "@sellbridge/shared/supplier-panel-orders-schema";
import {
  SUPPLIER_BACK_IN_STOCK_NOTE,
  SUPPLIER_OUT_OF_STOCK_NOTE,
} from "@sellbridge/shared/supplier-panel-orders-tabs";
import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
import { writeShipmentUpdate } from "@/features/fulfillment/shipments.server";
import { propagateApprovedChange } from "@/features/supplier-panel/catalog/catalog.server";
import { database } from "@/lib/server/database";

function noteUpdate(shipmentId: string, status: FulfillmentStatus, note: string) {
  return { shipmentId, status, carrier: "", trackingCode: "", trackingUrl: "", note };
}

/**
 * The supplier's "Sem estoque": the mark goes on the parcel first (it fails when the parcel moved
 * on), then each chosen product takes the count left (zero stops it) and the listings are told
 * at once. Returns the products changed, which the undo sends back.
 */
export async function markParcelOutOfStock(input: MarkOutOfStockInput): Promise<StockMarkChange[]> {
  await writeShipmentUpdate(
    noteUpdate(input.shipmentId, input.status, SUPPLIER_OUT_OF_STOCK_NOTE),
    { supplierId: input.supplierId },
  );
  const changes = await setParcelProductsStock(database, input);
  if (changes.length > 0) {
    logger.info("supplier_panel.out_of_stock_stock_set", {
      supplierId: input.supplierId,
      shipmentId: input.shipmentId,
      products: changes.length,
    });
    await propagateApprovedChange(changes.map((product) => product.productId));
  }
  return changes;
}

/** Undoes the mark right after it: the parcel's mark clears and each count comes back. */
export async function undoParcelOutOfStock(input: UndoOutOfStockInput): Promise<void> {
  await writeShipmentUpdate(
    noteUpdate(input.shipmentId, input.status, SUPPLIER_BACK_IN_STOCK_NOTE),
    { supplierId: input.supplierId },
  );
  const restored = await restoreMarkedStock(database, input);
  if (restored.length > 0) {
    await propagateApprovedChange(restored);
  }
}
