import type { Database } from "@sellbridge/database";
import {
  applyMarketplaceShipment,
  listShipmentsToTrack,
  touchShipmentTracking,
} from "@sellbridge/database/repositories";
import type { StoreCredentials } from "@sellbridge/marketplaces";
import { logger } from "@sellbridge/shared/logger";
import type { MarketplaceTrackingStatus } from "@sellbridge/shared/schemas";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import { decryptStoreCredentials, handleStoreAuthError } from "../lib/store-access.ts";

/** What the marketplace says about an order's parcel (`getMercadoLivreShipping`). */
export interface TrackedShipping {
  status: string;
  trackingStatus: MarketplaceTrackingStatus | null;
  buyerReturnDelivered: boolean;
  carrier: string | null;
  trackingCode: string | null;
  logisticType: string | null;
  estimatedDeliveryAt: Date | null;
  dispatchDeadlineAt: Date | null;
  /** The marketplace's shipment id, kept so a shipment notification finds the order. */
  shipmentId?: string | null;
}

export interface ShipmentTrackingDependencies {
  database: Database;
  cipher: TokenCipher;
  readShipping: (store: StoreCredentials, externalOrderId: string) => Promise<TrackedShipping>;
  /** Shipped or returned parcels move stock: the sync runs once after a run that changed any. */
  requestStockSync?: () => Promise<void>;
}

/** Orders read per run: every 30 minutes, the least recently read first. */
const TRACKING_BATCH_SIZE = 100;

type TrackedRow = Awaited<ReturnType<typeof listShipmentsToTrack>>[number];
export type TrackOutcome = "changed" | "unchanged" | "failed";

/** Sends the order to the back of the line; a failure here is logged, never fatal to the run. */
async function moveToBackOfLine(
  dependencies: Pick<ShipmentTrackingDependencies, "database">,
  row: TrackedRow,
) {
  try {
    await touchShipmentTracking(dependencies.database, row.tenantId, row.orderId);
  } catch (error) {
    logger.error("shipment.tracking_touch_failed", { orderId: row.orderId, error });
  }
}

/**
 * Reads one order's parcel and stores what changed. A failure is logged and sends the order to the
 * back of the line (a refused token expires the store); it never throws.
 */
export async function trackOrderShipment(
  dependencies: Pick<ShipmentTrackingDependencies, "database" | "cipher" | "readShipping">,
  row: TrackedRow,
): Promise<TrackOutcome> {
  try {
    if (row.accessTokenEnc === null) {
      throw new Error("Loja sem token de acesso");
    }
    // Inside the try: a token that no longer decrypts fails this order, not the whole run.
    const store = decryptStoreCredentials(dependencies.cipher, {
      externalShopId: row.externalShopId,
      accessTokenEnc: row.accessTokenEnc,
    });
    const shipping = await dependencies.readShipping(store, row.externalOrderId);
    const result = await applyMarketplaceShipment(
      dependencies.database,
      row.tenantId,
      row.orderId,
      shipping,
    );
    return result.changed ? "changed" : "unchanged";
  } catch (error) {
    logger.warn("shipment.tracking_failed", {
      tenantId: row.tenantId,
      storeConnectionId: row.storeConnectionId,
      orderId: row.orderId,
      error,
    });
    await moveToBackOfLine(dependencies, row);
    await handleStoreAuthError(
      dependencies.database,
      { id: row.storeConnectionId, accessTokenEnc: row.accessTokenEnc },
      error,
    );
    return "failed";
  }
}

/** Reads the parcels of Mercado Livre orders still on their way and stores what changed. */
export function createShipmentTrackingProcessor(dependencies: ShipmentTrackingDependencies) {
  return async function processShipmentTracking() {
    const rows = await listShipmentsToTrack(dependencies.database, { limit: TRACKING_BATCH_SIZE });
    const outcomes: TrackOutcome[] = [];
    // One at a time: each order costs the store a few marketplace calls.
    for (const row of rows) {
      outcomes.push(await trackOrderShipment(dependencies, row));
    }
    const summary = {
      changed: outcomes.filter((outcome) => outcome === "changed").length,
      updated: outcomes.filter((outcome) => outcome !== "failed").length,
      failed: outcomes.filter((outcome) => outcome === "failed").length,
    };
    if (summary.changed > 0 && dependencies.requestStockSync !== undefined) {
      await dependencies.requestStockSync();
    }
    logger.info("shipment.tracking_run", summary);
    return summary;
  };
}
