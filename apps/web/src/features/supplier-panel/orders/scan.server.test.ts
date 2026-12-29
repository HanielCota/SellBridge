import { expect, it, vi } from "vitest";

const { find, photos, write } = vi.hoisted(() => ({
  find: vi.fn<() => Promise<unknown[]>>(),
  photos: vi.fn<() => Promise<Map<string, string>>>(),
  write: vi.fn<() => Promise<void>>(),
}));

vi.mock("@sellbridge/database/repositories", () => ({
  findSupplierShipmentsByCode: find,
  itemPhotos: photos,
}));
vi.mock("@/features/fulfillment/shipments.server", () => ({ writeShipmentUpdate: write }));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@sellbridge/shared/logger", () => ({ logger: { info: vi.fn<() => void>() } }));

import { scanSupplierShipment } from "./scan.server";

it("does not dispatch a parcel when preparing the scan response fails", async () => {
  find.mockResolvedValue([
    {
      id: "shipment",
      status: "ready",
      orderStatus: "paid",
      preparationHold: null,
      carrier: "Mercado Envios",
      trackingCode: "ML123",
    },
  ]);
  photos.mockRejectedValueOnce(new Error("Photo lookup failed"));

  await expect(
    scanSupplierShipment({ supplierId: "supplier", code: "ML123", mode: "dispatch" }),
  ).rejects.toThrow("Photo lookup failed");
  expect(write).not.toHaveBeenCalled();
});
