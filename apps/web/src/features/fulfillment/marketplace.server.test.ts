import type { ShopeeShopAddress } from "@sellbridge/marketplaces";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupplierAddress } from "./shopee-pickup";

const NEW_ADDRESS: SupplierAddress = {
  cep: "35500-024",
  street: "Rua das Fábricas",
  number: "250",
  complement: "",
  neighborhood: "Centro",
  city: "Divinópolis",
  state: "MG",
};

const OLD_PICKUP: ShopeeShopAddress = {
  addressId: 7,
  roles: ["default", "pickup", "return"],
  address: "Rua Antiga, 101",
  district: "Centro",
  city: "Divinópolis",
  state: "MG",
  zipcode: "35501000",
};

const NEW_PICKUP: ShopeeShopAddress = {
  ...OLD_PICKUP,
  addressId: 8,
  address: "Rua das Fábricas, 250",
  zipcode: "35500024",
};

const STORE = { externalShopId: "shop-1", accessToken: "token" };

const CURRENT_SHOP = [
  { ...OLD_PICKUP, roles: ["default"] },
  { ...NEW_PICKUP, roles: ["pickup", "return"] },
] satisfies ShopeeShopAddress[];

let shopLocked = false;
/** The check takes the shop lock itself: called inside it, it would wait forever. */
let checkedInsideLock = false;

const mocks = vi.hoisted(() => ({
  withPickupAddressCheckTarget:
    vi.fn<
      (
        _database: unknown,
        _storeId: string,
        _tenantId: string,
        check: (transaction: unknown) => Promise<unknown>,
      ) => Promise<unknown>
    >(),
  orderSupplierProfiles: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
  readShopeeShopAddresses: vi.fn<() => Promise<ShopeeShopAddress[]>>(),
  readShopeePickupOptions: vi.fn<() => Promise<unknown>>(),
  setShopeePickupAndReturnAddress: vi.fn<(...input: unknown[]) => Promise<string>>(),
  shopeeLabel: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  shopeeBatch: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  checkPickupAddressAfterChange: vi.fn<(...input: unknown[]) => Promise<void>>(),
}));

vi.mock("@sellbridge/database/repositories", () => ({
  withPickupAddressCheckTarget: mocks.withPickupAddressCheckTarget,
}));
vi.mock("@sellbridge/marketplaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/marketplaces")>()),
  readShopeeShopAddresses: mocks.readShopeeShopAddresses,
  readShopeePickupOptions: mocks.readShopeePickupOptions,
  setShopeePickupAndReturnAddress: mocks.setShopeePickupAndReturnAddress,
}));
vi.mock("@sellbridge/database/repositories/marketplace-access", () => ({
  orderSupplierProfiles: mocks.orderSupplierProfiles,
  findParcelOrder: vi.fn<() => Promise<void>>(),
}));
vi.mock("@sellbridge/shared/supplier-fiscal", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/shared/supplier-fiscal")>()),
  readSupplierFiscalProfile: (stored: unknown) => stored,
}));
vi.mock("./label-access.server", () => ({
  labelAccess: async (_tenantId: string, orderId: string) => ({
    storeId: "store-1",
    marketplace: "shopee",
    store: STORE,
    shopName: "Loja da Pri",
    externalOrderId: `EXT-${orderId}`,
  }),
  orderStore: vi.fn<() => Promise<void>>(),
  storeCredentials: vi.fn<() => void>(),
}));
vi.mock("./label-providers.server", () => ({
  labelProviders: { shopee: mocks.shopeeLabel },
  batchProviders: { shopee: mocks.shopeeBatch },
}));
vi.mock("@/features/stores/pickup-address.server", () => ({
  checkPickupAddressAfterChange: mocks.checkPickupAddressAfterChange,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/marketplaces", () => ({
  shopeeApiConfig: {},
  mercadoLivreApiConfig: {},
}));

const { loadMarketplaceLabel, loadMarketplaceLabels, shopeePickupStep } =
  await import("./marketplace.server");

beforeEach(() => {
  mocks.withPickupAddressCheckTarget.mockReset();
  mocks.withPickupAddressCheckTarget.mockImplementation(
    async (_database, _storeId, _tenantId, check) => {
      shopLocked = true;
      try {
        return await check({});
      } finally {
        shopLocked = false;
      }
    },
  );
  checkedInsideLock = false;
  mocks.checkPickupAddressAfterChange.mockReset();
  mocks.checkPickupAddressAfterChange.mockImplementation(async () => {
    checkedInsideLock ||= shopLocked;
  });
  mocks.shopeeLabel.mockReset();
  mocks.orderSupplierProfiles.mockReset();
  mocks.orderSupplierProfiles.mockResolvedValue([{ fiscalProfile: { address: NEW_ADDRESS } }]);
  mocks.readShopeeShopAddresses.mockReset();
  mocks.readShopeePickupOptions.mockReset();
  mocks.shopeeBatch.mockReset();
  mocks.setShopeePickupAndReturnAddress.mockReset();
  mocks.setShopeePickupAndReturnAddress.mockResolvedValue("changed");
  mocks.readShopeePickupOptions.mockResolvedValue({ kind: "not_needed" });
  mocks.shopeeBatch.mockResolvedValue({ files: [], printed: [], refused: [] });
});

describe("loadMarketplaceLabel", () => {
  it("rechecks the sender under the shop lock before creating a label", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue([OLD_PICKUP]);
    const ask = { format: "pdf", allowGeneration: true } as const;

    await expect(loadMarketplaceLabel("tenant", "order-1", ask)).rejects.toThrow("CEP 35500-024");
    expect(mocks.withPickupAddressCheckTarget).toHaveBeenCalledWith(
      {},
      "store-1",
      "tenant",
      expect.any(Function),
    );
    expect(mocks.shopeeLabel).not.toHaveBeenCalled();
  });

  it("makes the label after the shop lock is released", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue(CURRENT_SHOP);
    let lockedWhileMaking: boolean | undefined;
    mocks.shopeeLabel.mockImplementation(async () => {
      lockedWhileMaking = shopLocked;
      return { file: { format: "pdf", bytes: new Uint8Array() } };
    });

    await loadMarketplaceLabel("tenant", "order-1", { format: "pdf", allowGeneration: true });

    expect(mocks.shopeeLabel).toHaveBeenCalledOnce();
    expect(lockedWhileMaking).toBe(false);
  });

  it("refuses a confirmed pickup at an address the supplier left since the pickup step", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue(CURRENT_SHOP);
    const ask = {
      format: "pdf",
      allowGeneration: true,
      pickup: { addressId: OLD_PICKUP.addressId, pickupTimeId: "slot-1" },
    } as const;

    await expect(loadMarketplaceLabel("tenant", "order-1", ask)).rejects.toThrow(
      "O endereço de coleta do fornecedor mudou",
    );
    expect(mocks.shopeeLabel).not.toHaveBeenCalled();
  });

  it("schedules a confirmed pickup that still names the supplier's address", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue(CURRENT_SHOP);
    mocks.shopeeLabel.mockResolvedValue({ file: { format: "pdf", bytes: new Uint8Array() } });
    const pickup = { addressId: NEW_PICKUP.addressId, pickupTimeId: "slot-1" };

    await loadMarketplaceLabel("tenant", "order-1", {
      format: "pdf",
      allowGeneration: true,
      pickup,
    });

    expect(mocks.shopeeLabel).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ pickup }),
    );
  });
});

describe("shopeePickupStep", () => {
  it("stops a drop-off label while the shop flags the old address and lacks the new one", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue([OLD_PICKUP]);

    const step = await shopeePickupStep("tenant", "order-1", null);

    expect(step).toEqual({
      kind: "missing",
      missing: {
        externalOrderId: "EXT-order-1",
        shopName: "Loja da Pri",
        supplierAddress: ["Rua das Fábricas, 250", "Centro, Divinópolis - MG", "CEP 35500-024"],
        ambiguous: false,
      },
    });
    expect(mocks.readShopeePickupOptions).not.toHaveBeenCalled();
    expect(mocks.setShopeePickupAndReturnAddress).not.toHaveBeenCalled();
  });

  it("flags the supplier's new address before the label when the shop already has it", async () => {
    const fresh = { ...NEW_PICKUP, roles: [] };
    mocks.readShopeeShopAddresses.mockResolvedValue([OLD_PICKUP, fresh]);

    const step = await shopeePickupStep("tenant", "order-1", null);

    expect(mocks.setShopeePickupAndReturnAddress).toHaveBeenCalledWith({}, STORE, fresh);
    expect(step).toEqual({ kind: "proceed", pickup: undefined });
  });

  it("lets the label go on once the new address is the shop's pickup and return", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue([
      { ...OLD_PICKUP, roles: ["default"] },
      { ...NEW_PICKUP, roles: ["pickup", "return"] },
    ]);

    const step = await shopeePickupStep("tenant", "order-1", null);

    expect(step).toEqual({ kind: "proceed", pickup: undefined });
    expect(mocks.setShopeePickupAndReturnAddress).not.toHaveBeenCalled();
  });
});

describe("loadMarketplaceLabels", () => {
  it("refuses a Shopee batch with conflicting sender addresses before changing the shop", async () => {
    mocks.orderSupplierProfiles.mockResolvedValueOnce([
      { fiscalProfile: { address: NEW_ADDRESS } },
    ]);
    mocks.orderSupplierProfiles.mockResolvedValueOnce([
      {
        fiscalProfile: {
          address: { ...NEW_ADDRESS, street: "Rua Antiga", number: "101", cep: "35501-000" },
        },
      },
    ]);
    mocks.readShopeeShopAddresses.mockResolvedValue([OLD_PICKUP, { ...NEW_PICKUP, roles: [] }]);

    const batch = await loadMarketplaceLabels("tenant", ["order-1", "order-2"], {
      format: "pdf",
      renewDocument: false,
    });

    expect(batch.refused.map((item) => item.orderId)).toEqual(["order-1", "order-2"]);
    expect(mocks.setShopeePickupAndReturnAddress).not.toHaveBeenCalled();
    expect(mocks.shopeeBatch).not.toHaveBeenCalled();
  });

  it("refuses every Shopee label of the batch while the shop lacks the supplier's new address", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue([OLD_PICKUP]);

    const batch = await loadMarketplaceLabels("tenant", ["order-1", "order-2"], {
      format: "pdf",
      renewDocument: false,
    });

    expect(mocks.shopeeBatch).not.toHaveBeenCalled();
    expect(mocks.readShopeeShopAddresses).toHaveBeenCalledTimes(1);
    expect(batch.refused.map((item) => item.orderId)).toEqual(["order-1", "order-2"]);
    expect(String(batch.refused[0]?.error)).toContain("CEP 35500-024");
  });

  it("flags the new address once and prints the whole batch", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue([OLD_PICKUP, { ...NEW_PICKUP, roles: [] }]);

    const batch = await loadMarketplaceLabels("tenant", ["order-1", "order-2"], {
      format: "pdf",
      renewDocument: false,
    });

    expect(mocks.setShopeePickupAndReturnAddress).toHaveBeenCalledTimes(1);
    expect(mocks.shopeeBatch).toHaveBeenCalledWith(STORE, ["EXT-order-1", "EXT-order-2"], {
      format: "pdf",
      renewDocument: false,
    });
    expect(batch.refused).toEqual([]);
  });

  it("prints the batch after the shop lock is released", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue(CURRENT_SHOP);
    let lockedWhilePrinting: boolean | undefined;
    mocks.shopeeBatch.mockImplementation(async () => {
      lockedWhilePrinting = shopLocked;
      return { files: [], printed: [], refused: [] };
    });

    await loadMarketplaceLabels("tenant", ["order-1"], { format: "pdf", renewDocument: false });

    expect(lockedWhilePrinting).toBe(false);
  });

  it("fails the batch instead of going on when the database fails inside the shop lock", async () => {
    mocks.orderSupplierProfiles.mockRejectedValue(new Error("connection lost"));

    await expect(
      loadMarketplaceLabels("tenant", ["order-1"], { format: "pdf", renewDocument: false }),
    ).rejects.toThrow("connection lost");
    expect(mocks.shopeeBatch).not.toHaveBeenCalled();
  });
});

describe("the store's address check after a label", () => {
  const batchAsk = { format: "pdf", renewDocument: false } as const;

  it("is recorded when the pickup step stops at the missing address", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue([OLD_PICKUP]);

    await shopeePickupStep("tenant", "order-1", null);

    expect(mocks.checkPickupAddressAfterChange).toHaveBeenCalledExactlyOnceWith(
      "store-1",
      "tenant",
    );
    expect(checkedInsideLock).toBe(false);
  });

  it("is recorded when the label itself is refused for the missing address", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue([OLD_PICKUP]);

    await expect(
      loadMarketplaceLabel("tenant", "order-1", { format: "pdf", allowGeneration: true }),
    ).rejects.toThrow("CEP 35500-024");

    expect(mocks.checkPickupAddressAfterChange).toHaveBeenCalledExactlyOnceWith(
      "store-1",
      "tenant",
    );
    expect(checkedInsideLock).toBe(false);
  });

  it("is recorded once for a whole batch refused for the missing address", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValue([OLD_PICKUP]);

    await loadMarketplaceLabels("tenant", ["order-1", "order-2"], batchAsk);

    expect(mocks.checkPickupAddressAfterChange).toHaveBeenCalledExactlyOnceWith(
      "store-1",
      "tenant",
    );
    expect(checkedInsideLock).toBe(false);
  });

  it("is left alone when the shop has the address or could not be read", async () => {
    mocks.readShopeeShopAddresses.mockResolvedValueOnce(CURRENT_SHOP);
    await loadMarketplaceLabels("tenant", ["order-1"], batchAsk);
    mocks.readShopeeShopAddresses.mockRejectedValueOnce(new Error("Shopee offline"));
    await loadMarketplaceLabels("tenant", ["order-1"], batchAsk);

    expect(mocks.checkPickupAddressAfterChange).not.toHaveBeenCalled();
  });
});
