import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findOrderStore: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("@sellbridge/database/repositories", () => ({
  findOrderLabelParcels: async () => ({ parcelCount: 1, supplierIds: ["supplier-1"] }),
  findOnBehalfLabelParcels: async () => [],
}));
vi.mock("@sellbridge/database/repositories/marketplace-access", () => ({
  findOrderStore: mocks.findOrderStore,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/marketplaces", () => ({ tokenCipher: { decrypt: () => "token" } }));

const { labelAccess } = await import("./label-access.server");

const store = {
  id: "store-1",
  marketplace: "shopee",
  manual: false,
  status: "connected",
  expiresAt: null,
  accessTokenEnc: "encrypted",
  externalShopId: "8210",
  shopName: "Loja da Pri",
};

function orderOf(changes: Partial<Record<keyof typeof store, unknown>>) {
  return {
    externalOrderId: "EXT-1",
    orderStatus: "paid",
    cancelRequestedAt: null,
    store: { ...store, ...changes },
  };
}

beforeEach(() => {
  mocks.findOrderStore.mockReset();
});

describe("labelAccess", () => {
  it("gives the store of an order that came from a connected shop", async () => {
    mocks.findOrderStore.mockResolvedValue(orderOf({}));

    await expect(labelAccess("tenant-1", "order-1")).resolves.toMatchObject({
      storeId: "store-1",
      externalOrderId: "EXT-1",
    });
  });

  it("refuses the label while the buyer's request to cancel is open", async () => {
    mocks.findOrderStore.mockResolvedValue({ ...orderOf({}), cancelRequestedAt: new Date() });

    await expect(labelAccess("tenant-1", "order-1")).rejects.toThrow(/pediu para cancelar/);
  });

  it("still reads the code of a parcel posted before the request to cancel", async () => {
    mocks.findOrderStore.mockResolvedValue({ ...orderOf({}), cancelRequestedAt: new Date() });

    await expect(labelAccess("tenant-1", "order-1", { postedParcel: true })).resolves.toMatchObject(
      { storeId: "store-1" },
    );
  });

  it("sends the supplier to the reseller for a sale typed in, never to reconnect a store", async () => {
    mocks.findOrderStore.mockResolvedValue(orderOf({ manual: true, accessTokenEnc: null }));

    await expect(labelAccess("tenant-1", "order-1")).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringMatching(/ainda não enviou a etiqueta/),
    });
  });
});
