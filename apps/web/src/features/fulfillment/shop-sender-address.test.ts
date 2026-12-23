import type { ShopeeShopAddress } from "@sellbridge/marketplaces";
import { describe, expect, it } from "vitest";
import { shopAddressDifferences, shopSenderPlan } from "./shop-sender-address";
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

function place(overrides: Partial<ShopeeShopAddress>): ShopeeShopAddress {
  return {
    addressId: 8,
    roles: [],
    address: "Rua das Fábricas, 250",
    district: "Centro",
    city: "Divinópolis",
    state: "MG",
    zipcode: "35500024",
    ...overrides,
  };
}

const OLD_PLACE = place({ addressId: 7, address: "Rua Antiga, 101", zipcode: "35501000" });

describe("shopSenderPlan", () => {
  it("refuses while the shop flags the old address and lacks the supplier's new one", () => {
    const addresses = [{ ...OLD_PLACE, roles: ["default", "pickup", "return"] as const }];

    const plan = shopSenderPlan(addresses, NEW_ADDRESS);

    expect(plan).toEqual({ kind: "missing" });
  });

  it("flags the supplier's new address when the shop has it but still flags the old one", () => {
    const fresh = place({});
    const addresses = [{ ...OLD_PLACE, roles: ["default", "pickup", "return"] as const }, fresh];

    const plan = shopSenderPlan(addresses, NEW_ADDRESS);

    expect(plan).toEqual({ kind: "flag", address: fresh });
  });

  it("goes on once the supplier's new address holds pickup and return", () => {
    const addresses = [
      { ...OLD_PLACE, roles: ["default"] as const },
      place({ roles: ["pickup", "return"] }),
    ];

    const plan = shopSenderPlan(addresses, NEW_ADDRESS);

    expect(plan).toEqual({ kind: "current" });
  });

  it("asks for the flags again when only the return address is still the old one", () => {
    const fresh = place({ roles: ["pickup"] });
    const addresses = [{ ...OLD_PLACE, roles: ["return"] as const }, fresh];

    const plan = shopSenderPlan(addresses, NEW_ADDRESS);

    expect(plan).toEqual({ kind: "flag", address: fresh });
  });

  it("does not treat a different unit at the same street number as the current sender", () => {
    const oldUnit = place({
      addressId: 7,
      address: "Rua das Fábricas, 250 - Apto 10",
      roles: ["pickup", "return"],
    });
    const newUnit = place({ addressId: 8, address: "Rua das Fabricas, 250, Apto 20" });
    const supplier = { ...NEW_ADDRESS, complement: "Apto 20" };

    expect(shopSenderPlan([oldUnit], supplier)).toEqual({ kind: "missing" });
    expect(shopSenderPlan([oldUnit, newUnit], supplier)).toEqual({
      kind: "flag",
      address: newUnit,
    });
  });

  it("reads the default address as the sender while no pickup address is flagged", () => {
    const plan = shopSenderPlan([place({ roles: ["default"] })], NEW_ADDRESS);

    expect(plan).toEqual({ kind: "current" });
  });

  it("refuses when the supplier's address is in the shop twice", () => {
    const addresses = [OLD_PLACE, place({ addressId: 8 }), place({ addressId: 9 })];

    const plan = shopSenderPlan(addresses, NEW_ADDRESS);

    expect(plan).toEqual({ kind: "ambiguous" });
  });
});

describe("shopAddressDifferences", () => {
  it("names only the complement when the rest is the supplier's address", () => {
    const supplier = { ...NEW_ADDRESS, complement: "Galpão 2" };

    expect(shopAddressDifferences(place({}), supplier)).toEqual(["complement"]);
  });

  it("names every part of an address that is somewhere else", () => {
    expect(shopAddressDifferences(OLD_PLACE, NEW_ADDRESS)).toEqual(["cep", "street", "number"]);
  });
});
