import {
  restoreZeroedStock,
  type ZeroedProduct,
  zeroParcelProductsStock,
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
 * on), then the chosen products drop to zero and the listings are told at once. Returns the
 * products zeroed, which the undo sends back.
 */
export async function markParcelOutOfStock(input: MarkOutOfStockInput): Promise<ZeroedProduct[]> {
  await writeShipmentUpdate(
    noteUpdate(input.shipmentId, input.status, SUPPLIER_OUT_OF_STOCK_NOTE),
    { supplierId: input.supplierId },
  );
  const zeroed = await zeroParcelProductsStock(database, input);
  if (zeroed.length > 0) {
    logger.info("supplier_panel.out_of_stock_zeroed", {
      supplierId: input.supplierId,
      shipmentId: input.shipmentId,
      products: zeroed.length,
    });
    await propagateApprovedChange(zeroed.map((product) => product.productId));
  }
  return zeroed;
}

/** Undoes the mark right after it: the parcel's mark clears and each count comes back. */
export async function undoParcelOutOfStock(input: UndoOutOfStockInput): Promise<void> {
  await writeShipmentUpdate(
    noteUpdate(input.shipmentId, input.status, SUPPLIER_BACK_IN_STOCK_NOTE),
    { supplierId: input.supplierId },
  );
  const restored = await restoreZeroedStock(database, input);
  if (restored.length > 0) {
    await propagateApprovedChange(restored);
  }
}
