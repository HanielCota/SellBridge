import type {
  PickupAddressCheckTarget,
  PickupAddressLastCheck,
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

const READY_CHECK: PickupAddressLastCheck = {
  result: "ready",
  supplierId: "supplier-1",
  checkedAt: new Date("2026-12-10T12:00:00Z"),
  appliedAt: new Date("2026-12-10T12:00:00Z"),
};

const MISSING_CHECK: PickupAddressLastCheck = {
  ...READY_CHECK,
  result: "missing",
  appliedAt: null,
};

let lastCheck: PickupAddressLastCheck | null = null;

function target(): PickupAddressCheckTarget {
  return {
    id: "store-1",
    tenantId: "tenant-1",
    shopName: "Loja da Pri",
    marketplace: "shopee",
    externalShopId: "shop-1",
    accessTokenEnc: "enc:token",
    suppliers: [{ id: "supplier-1", name: "StockShopp", address: NEW_ADDRESS }],
    lastCheck,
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

const { recheckPickupAddressForTenant, recheckStoresAfterSupplierSave } =
  await import("./pickup-address.server");

beforeEach(() => {
  lastCheck = null;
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

const ONLY_WHEN_MOVED = { alsoWhenUnchanged: false };
const ALSO_WHEN_UNCHANGED = { alsoWhenUnchanged: true };

describe("recheckStoresAfterSupplierSave", () => {
  it("flags the supplier's new address on its stores' Shopee shops when they already have it", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue([OLD_PLACE, NEW_PLACE]);

    await recheckStoresAfterSupplierSave("supplier-1", OLD_ADDRESS, ONLY_WHEN_MOVED);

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

    await recheckStoresAfterSupplierSave("supplier-1", OLD_ADDRESS, ONLY_WHEN_MOVED);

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
    await recheckStoresAfterSupplierSave(
      "supplier-1",
      {
        ...NEW_ADDRESS,
        street: " rua das fábricas ",
      },
      ONLY_WHEN_MOVED,
    );

    expect(mocks.listPickupAddressStoresOfSupplier).not.toHaveBeenCalled();
    expect(mocks.readShopeeShopAddresses).not.toHaveBeenCalled();
  });

  it("checks the stores of a supplier that moved before, when an admin saves it on the same address", async () => {
    lastCheck = READY_CHECK;
    mocks.readShopeeShopAddresses.mockResolvedValue([OLD_PLACE]);

    await recheckStoresAfterSupplierSave("supplier-1", NEW_ADDRESS, ALSO_WHEN_UNCHANGED);

    expect(mocks.recordPickupAddressCheck).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ storeConnectionId: "store-1", result: "missing" }),
    );
    expect(mocks.notifyPickupAddressNeeded).toHaveBeenCalledOnce();
  });

  it("does not tell the reseller again when an admin saves a supplier whose address they were already asked for", async () => {
    lastCheck = MISSING_CHECK;
    mocks.readShopeeShopAddresses.mockResolvedValue([OLD_PLACE]);

    await recheckStoresAfterSupplierSave("supplier-1", NEW_ADDRESS, ALSO_WHEN_UNCHANGED);

    expect(mocks.recordPickupAddressCheck).toHaveBeenCalled();
    expect(mocks.notifyPickupAddressNeeded).not.toHaveBeenCalled();
  });
});

describe("recheckPickupAddressForTenant", () => {
  it("answers with what is off in the address the reseller registered", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue([
      OLD_PLACE,
      { ...NEW_PLACE, address: "Rua das Fábricas, 25" },
    ]);

    const answer = await recheckPickupAddressForTenant("tenant-1", "store-1");

    expect(answer).toEqual({ result: "missing", differences: ["number"] });
  });

  it("does not read the store again right after a check, and says so", async () => {
    lastCheck = { ...MISSING_CHECK, checkedAt: new Date() };

    const answer = await recheckPickupAddressForTenant("tenant-1", "store-1");

    expect(answer).toEqual({ result: "missing", differences: null });
    expect(mocks.readShopeeShopAddresses).not.toHaveBeenCalled();
  });
});
