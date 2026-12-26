import type { PickupAddressSupplier } from "@sellbridge/database/repositories";
import { marketplaceError, type ShopeeShopAddress } from "@sellbridge/marketplaces";
import { describe, expect, it, vi } from "vitest";
import { judgeStorePickupAddress, type PickupAddressCalls } from "./pickup-address-check";

const supplier: PickupAddressSupplier = {
  id: "supplier-1",
  name: "Fornecedor Teste",
  address: {
    cep: "30130-110",
    street: "Avenida Afonso Pena",
    number: "1500",
    complement: "",
    neighborhood: "Centro",
    city: "Belo Horizonte",
    state: "MG",
  },
};

function shopAddress(addressId: number, line: string, roles: ShopeeShopAddress["roles"]) {
  return {
    addressId,
    roles,
    address: line,
    district: "Centro",
    city: "Belo Horizonte",
    state: "MG",
    zipcode: line.includes("Afonso") ? "30130110" : "01310100",
  };
}

const resellerHome = shopAddress(1, "Rua Augusta, 200", ["default", "pickup", "return"]);
const warehouse = shopAddress(2, "Avenida Afonso Pena, 1500", []);

function calls(overrides: Partial<PickupAddressCalls>): PickupAddressCalls {
  return {
    readShopeeAddresses: async () => [],
    makeShopeePickupAndReturn: async () => "changed",
    readMercadoLivreAddresses: async () => [],
    ...overrides,
  };
}

describe("judgeStorePickupAddress on Shopee", () => {
  it("flags the supplier's address the shop already has and leaves the reseller's address", async () => {
    const makeShopeePickupAndReturn = vi.fn<PickupAddressCalls["makeShopeePickupAndReturn"]>(
      async () => "changed",
    );

    const verdict = await judgeStorePickupAddress(
      { marketplace: "shopee", suppliers: [supplier] },
      calls({
        readShopeeAddresses: async () => [resellerHome, warehouse],
        makeShopeePickupAndReturn,
      }),
    );

    expect(verdict).toEqual({ result: "ready", supplierId: "supplier-1", applied: true });
    expect(makeShopeePickupAndReturn).toHaveBeenCalledWith(warehouse);
  });

  it("does not report success when the shop edits the selected location", async () => {
    const verdict = await judgeStorePickupAddress(
      { marketplace: "shopee", suppliers: [supplier] },
      calls({
        readShopeeAddresses: async () => [warehouse],
        makeShopeePickupAndReturn: async () => "address_changed",
      }),
    );
    expect(verdict).toEqual({ result: "missing", supplierId: supplier.id, applied: false });
  });

  it("changes nothing when the supplier's address already serves pickup and return", async () => {
    const makeShopeePickupAndReturn = vi.fn<PickupAddressCalls["makeShopeePickupAndReturn"]>(
      async () => "changed",
    );

    const verdict = await judgeStorePickupAddress(
      { marketplace: "shopee", suppliers: [supplier] },
      calls({
        readShopeeAddresses: async () => [{ ...warehouse, roles: ["pickup", "return"] }],
        makeShopeePickupAndReturn,
      }),
    );

    expect(verdict).toEqual({ result: "ready", supplierId: "supplier-1", applied: false });
    expect(makeShopeePickupAndReturn).not.toHaveBeenCalled();
  });

  it("says what is off when the shop has the supplier's address with another number", async () => {
    const mistyped = { ...warehouse, address: "Avenida Afonso Pena, 150" };

    const verdict = await judgeStorePickupAddress(
      { marketplace: "shopee", suppliers: [supplier] },
      calls({ readShopeeAddresses: async () => [resellerHome, mistyped] }),
    );

    expect(verdict).toEqual({
      result: "missing",
      supplierId: "supplier-1",
      applied: false,
      differences: ["number"],
    });
  });

  it("asks the reseller to add the address when the shop does not have it", async () => {
    const verdict = await judgeStorePickupAddress(
      { marketplace: "shopee", suppliers: [supplier] },
      calls({ readShopeeAddresses: async () => [resellerHome] }),
    );

    expect(verdict.result).toBe("missing");
  });

  it("does not change another street or unit with the same CEP and number", async () => {
    const makeShopeePickupAndReturn = vi.fn<PickupAddressCalls["makeShopeePickupAndReturn"]>(
      async () => "changed",
    );
    const verdict = await judgeStorePickupAddress(
      { marketplace: "shopee", suppliers: [supplier] },
      calls({
        readShopeeAddresses: async () => [
          { ...warehouse, address: "Rua das Flores, 1500" },
          { ...warehouse, address: "Avenida Afonso Pena, 1500 - Sala 12" },
        ],
        makeShopeePickupAndReturn,
      }),
    );
    expect(verdict.result).toBe("missing");
    expect(makeShopeePickupAndReturn).not.toHaveBeenCalled();
  });

  it("leaves duplicate address records for the reseller to mark", async () => {
    const makeShopeePickupAndReturn = vi.fn<PickupAddressCalls["makeShopeePickupAndReturn"]>(
      async () => "changed",
    );
    const verdict = await judgeStorePickupAddress(
      { marketplace: "shopee", suppliers: [supplier] },
      calls({
        readShopeeAddresses: async () => [warehouse, { ...warehouse, addressId: 3 }],
        makeShopeePickupAndReturn,
      }),
    );
    expect(verdict.result).toBe("not_marked");
    expect(makeShopeePickupAndReturn).not.toHaveBeenCalled();
  });

  it("tells the reseller to flag it by hand when Shopee refuses the change", async () => {
    const verdict = await judgeStorePickupAddress(
      { marketplace: "shopee", suppliers: [supplier] },
      calls({
        readShopeeAddresses: async () => [warehouse],
        makeShopeePickupAndReturn: async () => {
          throw marketplaceError("BR pickup address SRN is invalid", { retryable: false });
        },
      }),
    );

    expect(verdict.result).toBe("not_marked");
  });

  it("is unavailable when Shopee does not answer", async () => {
    const verdict = await judgeStorePickupAddress(
      { marketplace: "shopee", suppliers: [supplier] },
      calls({
        readShopeeAddresses: async () => {
          throw marketplaceError("Shopee fora do ar", { retryable: true });
        },
      }),
    );

    expect(verdict.result).toBe("unavailable");
  });
});

describe("judgeStorePickupAddress rules for every marketplace", () => {
  it("changes nothing when the store sells several suppliers", async () => {
    const readShopeeAddresses = vi.fn<PickupAddressCalls["readShopeeAddresses"]>(async () => [
      warehouse,
    ]);

    const verdict = await judgeStorePickupAddress(
      { marketplace: "shopee", suppliers: [supplier, { ...supplier, id: "supplier-2" }] },
      calls({ readShopeeAddresses }),
    );

    expect(verdict).toEqual({ result: "several_suppliers", supplierId: null, applied: false });
    expect(readShopeeAddresses).not.toHaveBeenCalled();
  });

  it("waits for the supplier when its address is not on file", async () => {
    const verdict = await judgeStorePickupAddress(
      { marketplace: "mercado_livre", suppliers: [{ ...supplier, address: null }] },
      calls({}),
    );

    expect(verdict.result).toBe("no_supplier_address");
  });

  it("is ready on Mercado Livre when the selling address is the supplier's", async () => {
    const verdict = await judgeStorePickupAddress(
      { marketplace: "mercado_livre", suppliers: [supplier] },
      calls({
        readMercadoLivreAddresses: async () => [
          { zipCode: "30130110", street: "Av. Afonso Pena", number: "1500", types: ["selling"] },
        ],
      }),
    );

    expect(verdict.result).toBe("ready");
  });
});
