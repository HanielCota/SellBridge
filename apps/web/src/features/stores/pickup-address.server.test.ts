import type {
  PickupAddressCheckTarget,
  PickupSupplierAddress,
} from "@sellbridge/database/repositories";
import type { ShopeeShopAddress } from "@sellbridge/marketplaces";
import { beforeEach, describe, expect, it, vi } from "vitest";

const OLD_ADDRESS: PickupSupplierAddress = {
  cep: "35501-000",
  street: "Rua Antiga",
  number: "101",
  complement: "",
  neighborhood: "Centro",
  city: "Divinópolis",
  state: "MG",
};

const NEW_ADDRESS: PickupSupplierAddress = {
  ...OLD_ADDRESS,
  cep: "35500-024",
  street: "Rua das Fábricas",
  number: "250",
};

const OLD_PLACE: ShopeeShopAddress = {
  addressId: 7,
  roles: ["default", "pickup", "return"],
  address: "Rua Antiga, 101",
  district: "Centro",
  city: "Divinópolis",
  state: "MG",
  zipcode: "35501000",
};

const NEW_PLACE: ShopeeShopAddress = {
  ...OLD_PLACE,
  addressId: 8,
  roles: [],
  address: "Rua das Fábricas, 250",
  zipcode: "35500024",
};

function target(): PickupAddressCheckTarget {
  return {
    id: "store-1",
    tenantId: "tenant-1",
    shopName: "Loja da Pri",
    marketplace: "shopee",
    externalShopId: "shop-1",
    accessTokenEnc: "enc:token",
    suppliers: [{ id: "supplier-1", name: "StockShopp", address: NEW_ADDRESS }],
    lastCheck: null,
  };
}

const mocks = vi.hoisted(() => ({
  findSupplierPickupAddress: vi.fn<() => Promise<PickupSupplierAddress | null>>(),
  listPickupAddressStoresOfSupplier: vi.fn<() => Promise<{ id: string; tenantId: string }[]>>(),
  recordPickupAddressCheck: vi.fn<(...input: unknown[]) => Promise<string>>(),
  notifyPickupAddressNeeded: vi.fn<(...input: unknown[]) => Promise<void>>(),
  readShopeeShopAddresses: vi.fn<() => Promise<ShopeeShopAddress[]>>(),
  setShopeePickupAndReturnAddress: vi.fn<(...input: unknown[]) => Promise<string>>(),
}));

vi.mock("@sellbridge/database/repositories", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/database/repositories")>()),
  findSupplierPickupAddress: mocks.findSupplierPickupAddress,
  listPickupAddressStoresOfSupplier: mocks.listPickupAddressStoresOfSupplier,
  recordPickupAddressCheck: mocks.recordPickupAddressCheck,
  notifyPickupAddressNeeded: mocks.notifyPickupAddressNeeded,
  clearPickupAddressCheck: vi.fn<() => Promise<void>>(),
  withPickupAddressCheckTarget: async (
    _database: unknown,
    _storeId: string,
    _tenantId: string,
    check: (transaction: unknown, found: PickupAddressCheckTarget) => Promise<unknown>,
  ) => await check({}, target()),
}));
vi.mock("@sellbridge/marketplaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/marketplaces")>()),
  readShopeeShopAddresses: mocks.readShopeeShopAddresses,
  setShopeePickupAndReturnAddress: mocks.setShopeePickupAndReturnAddress,
  readMercadoLivreAccountAddresses: vi.fn<() => Promise<never[]>>(),
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/marketplaces", () => ({
  shopeeApiConfig: {},
  mercadoLivreApiConfig: {},
  tokenCipher: { decrypt: (value: string) => value.replace("enc:", "") },
}));

const { recheckStoresAfterSupplierSave } = await import("./pickup-address.server");

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.findSupplierPickupAddress.mockResolvedValue(NEW_ADDRESS);
  mocks.listPickupAddressStoresOfSupplier.mockResolvedValue([
    { id: "store-1", tenantId: "tenant-1" },
  ]);
  mocks.recordPickupAddressCheck.mockImplementation(async (_transaction, record) =>
    String(Reflect.get(Object(record), "result")),
  );
  mocks.setShopeePickupAndReturnAddress.mockResolvedValue("changed");
});

describe("recheckStoresAfterSupplierSave", () => {
  it("flags the supplier's new address on its stores' Shopee shops when they already have it", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue([OLD_PLACE, NEW_PLACE]);

    await recheckStoresAfterSupplierSave("supplier-1", OLD_ADDRESS);

    expect(mocks.setShopeePickupAndReturnAddress).toHaveBeenCalledWith(
      expect.anything(),
      { externalShopId: "shop-1", accessToken: "token" },
      NEW_PLACE,
    );
    expect(mocks.recordPickupAddressCheck).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ storeConnectionId: "store-1", result: "ready", applied: true }),
    );
    expect(mocks.notifyPickupAddressNeeded).not.toHaveBeenCalled();
  });

  it("turns the store to the warning and tells the reseller when the shop lacks the new address", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue([OLD_PLACE]);

    await recheckStoresAfterSupplierSave("supplier-1", OLD_ADDRESS);

    expect(mocks.recordPickupAddressCheck).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ storeConnectionId: "store-1", result: "missing" }),
    );
    expect(mocks.notifyPickupAddressNeeded).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ supplierName: "StockShopp" }),
    );
  });

  it("leaves the stores alone when the save kept the same address", async () => {
    await recheckStoresAfterSupplierSave("supplier-1", {
      ...NEW_ADDRESS,
      street: " rua das fábricas ",
    });

    expect(mocks.listPickupAddressStoresOfSupplier).not.toHaveBeenCalled();
    expect(mocks.readShopeeShopAddresses).not.toHaveBeenCalled();
  });
});
