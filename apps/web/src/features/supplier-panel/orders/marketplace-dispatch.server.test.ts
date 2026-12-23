import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findParcel: vi.fn<(database: unknown, input: unknown) => Promise<unknown>>(),
  readShopee: vi.fn<() => Promise<string | null>>(),
  ship: vi.fn<(update: unknown, scope: unknown) => Promise<unknown>>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  findSupplierDispatchParcel: mocks.findParcel,
}));
vi.mock("@sellbridge/marketplaces", () => ({ readShopeeTrackingNumber: mocks.readShopee }));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/marketplaces", () => ({ shopeeApiConfig: {} }));
vi.mock("@/features/fulfillment/label-access.server", () => ({
  labelAccess: async () => ({ store: {}, externalOrderId: "SHOPEE-1" }),
}));
vi.mock("@/features/fulfillment/marketplace.server", () => ({
  loadMarketplaceShipping: vi.fn<() => Promise<unknown>>(),
}));
vi.mock("@/features/fulfillment/shipments.server", () => ({ shipParcelOnce: mocks.ship }));
import { dispatchFromMarketplace, loadDispatchTrackingCode } from "./marketplace-dispatch.server";

const input = {
  supplierId: "8c1f2b6e-3c1a-4a59-9d2e-1b2c3d4e5f60",
  shipmentId: "11111111-1111-4111-8111-111111111111",
};
const parcel = {
  tenantId: "tenant",
  orderId: "order",
  status: "ready",
  carrier: null,
  trackingCode: null,
  marketplace: "shopee",
  splitOrder: false,
  manualSale: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findParcel.mockResolvedValue(parcel);
  mocks.readShopee.mockResolvedValue("BR001");
  mocks.ship.mockResolvedValue({ statusChanged: true });
});

describe("loadDispatchTrackingCode", () => {
  it("reads the code of a parcel about to ship", async () => {
    expect(await loadDispatchTrackingCode(input)).toBe("BR001");
  });

  it("never asks the marketplace for a parcel the supplier does not have", async () => {
    mocks.findParcel.mockResolvedValue(null);

    await expect(loadDispatchTrackingCode(input)).rejects.toThrow("Pacote não encontrado");
    expect(mocks.findParcel).toHaveBeenCalledWith({}, input);
    expect(mocks.readShopee).not.toHaveBeenCalled();
  });

  it("asks for the typed code of a sale typed in by hand, never the marketplace", async () => {
    mocks.findParcel.mockResolvedValue({ ...parcel, manualSale: true });

    await expect(loadDispatchTrackingCode(input)).rejects.toThrow(
      "Escreva a transportadora e o código de rastreio",
    );
    expect(mocks.readShopee).not.toHaveBeenCalled();
  });

  it("does not ask the marketplace while the parcel is not about to ship", async () => {
    mocks.findParcel.mockResolvedValue({ ...parcel, status: "picking" });

    expect(await loadDispatchTrackingCode(input)).toBeNull();
    expect(mocks.readShopee).not.toHaveBeenCalled();
  });
});

describe("dispatchFromMarketplace", () => {
  it("ships with the code read now and the carrier the supplier typed", async () => {
    await dispatchFromMarketplace({ ...input, carrier: "Correios", note: "" });

    expect(mocks.ship).toHaveBeenCalledWith(
      expect.objectContaining({ status: "shipped", carrier: "Correios", trackingCode: "BR001" }),
      { supplierId: input.supplierId },
    );
  });

  it("changes nothing when the parcel already left, so a retry succeeds in silence", async () => {
    mocks.findParcel.mockResolvedValue({ ...parcel, status: "shipped", trackingCode: "TYPED1" });

    const result = await dispatchFromMarketplace({ ...input, carrier: "", note: "Na agência" });

    expect(result).toEqual({ statusChanged: false });
    expect(mocks.readShopee).not.toHaveBeenCalled();
    expect(mocks.ship).not.toHaveBeenCalled();
  });

  it("refuses with the reason while the marketplace has no code", async () => {
    mocks.readShopee.mockResolvedValue(null);

    await expect(dispatchFromMarketplace({ ...input, carrier: "", note: "" })).rejects.toThrow(
      "A Shopee ainda não liberou o código",
    );
    expect(mocks.ship).not.toHaveBeenCalled();
  });
});
