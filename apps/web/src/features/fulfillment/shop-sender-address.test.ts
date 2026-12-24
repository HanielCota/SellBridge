import type { ShopeeShopAddress } from "@sellbridge/marketplaces";
import { describe, expect, it } from "vitest";
import {
  almostSupplierDifferences,
  matchesShopeeSupplierAddress,
  shopAddressDifferences,
  shopSenderPlan,
} from "./shop-sender-address";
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

describe("matchesShopeeSupplierAddress", () => {
  const supplier = { ...NEW_ADDRESS, complement: "Galpão 2" };

  it.each([
    "Rua das Fábricas, 250 - Galpão 2",
    "Rua das Fábricas, 250, Galpão 2",
    "Rua das Fábricas, 250 Galpão 2",
    "Rua das Fábricas 250 Galpão 2",
    "R. das Fabricas, 250 (GALPÃO 2)",
    "Rua das Fábricas, nº 250 - Galpão 2",
    "Rua das Fábricas, n. 250 - Galpão 2",
    "Rua das Fábricas, número 250 - Galpão nº 2",
    "Rua das Fábricas, 250 - Galpão 02",
    "Centro, Rua das Fábricas, 250 - Galpão 2",
    "Rua das Fábricas, 250 - Galpão 2, Centro",
    "Rua das Fábricas, 250, Centro, Galpão 2",
    "Rua das Fábricas, Centro, 250 - Galpão 2",
    "Galpão 2, Rua das Fábricas, 250",
  ])("takes the supplier's address written as %s", (address) => {
    expect(matchesShopeeSupplierAddress(place({ address }), supplier)).toBe(true);
  });

  it.each([
    ["another street", "Rua das Flores, 250 - Galpão 2"],
    ["another kind of street", "Avenida das Fábricas, 250 - Galpão 2"],
    ["a longer street name", "Rua das Fábricas Velhas, 250 - Galpão 2"],
    ["another number", "Rua das Fábricas, 251 - Galpão 2"],
    ["a number that only starts the same", "Rua das Fábricas, 2500 - Galpão 2"],
    ["the number and the unit swapped", "Rua das Fábricas, 2 - Galpão 250"],
    ["no number", "Rua das Fábricas - Galpão 2"],
    ["another unit", "Rua das Fábricas, 250 - Galpão 3"],
    ["a unit that only starts the same", "Rua das Fábricas, 250 - Galpão 20"],
    ["no unit", "Rua das Fábricas, 250"],
    ["the district in place of the unit", "Rua das Fábricas, 250, Centro"],
    ["a second unit", "Rua das Fábricas, 250 - Galpão 2, Sala 5"],
    ["a district Shopee does not report", "Rua das Fábricas, 250 - Galpão 2, Niterói"],
  ])("refuses %s", (_reason, address) => {
    expect(matchesShopeeSupplierAddress(place({ address }), supplier)).toBe(false);
  });

  it("refuses the same line in another CEP", () => {
    const elsewhere = place({ address: "Rua das Fábricas, 250 - Galpão 2", zipcode: "35500025" });

    expect(matchesShopeeSupplierAddress(elsewhere, supplier)).toBe(false);
  });

  it("takes the parts of the complement in another order, never with their numbers swapped", () => {
    const twoParts = { ...NEW_ADDRESS, complement: "Galpão 2, Bloco 3" };
    const reordered = place({ address: "Rua das Fábricas, 250 - Bloco 3 Galpão 2" });
    const swapped = place({ address: "Rua das Fábricas, 250 - Bloco 2 Galpão 3" });

    expect(matchesShopeeSupplierAddress(reordered, twoParts)).toBe(true);
    expect(matchesShopeeSupplierAddress(swapped, twoParts)).toBe(false);
  });

  it.each([
    ["N 250", "Rua das Fábricas, N 250"],
    ["n. 250", "Rua das Fábricas, n. 250"],
    ["N 250", "Rua das Fábricas, 250"],
    ["nº 250", "Rua das Fábricas, N 250"],
    ["S/N", "Rua das Fábricas, S/N"],
  ])("takes a supplier's number stored as %s in the line %s", (number, address) => {
    expect(matchesShopeeSupplierAddress(place({ address }), { ...NEW_ADDRESS, number })).toBe(true);
  });

  it.each([
    ["N 250", "Rua das Fábricas, N 251"],
    ["N 250", "Rua das Fábricas, S/N"],
    ["S/N", "Rua das Fábricas, 250"],
    ["N", "Rua das Fábricas, 250"],
  ])("refuses a supplier's number stored as %s in the line %s", (number, address) => {
    expect(matchesShopeeSupplierAddress(place({ address }), { ...NEW_ADDRESS, number })).toBe(
      false,
    );
  });

  it("keeps each number with its unit when commas part them", () => {
    const commas = { ...NEW_ADDRESS, complement: "Bloco, 1, Sala, 2" };
    const same = place({ address: "Rua das Fábricas, 250 - Sala 2, Bloco 1" });
    const swapped = place({ address: "Rua das Fábricas, 250 - Bloco 2, Sala 1" });

    expect(matchesShopeeSupplierAddress(same, commas)).toBe(true);
    expect(matchesShopeeSupplierAddress(swapped, commas)).toBe(false);
  });

  it("refuses a unit the supplier does not have, and takes the district alone", () => {
    const withUnit = place({ address: "Rua das Fábricas, 250 - Loja A" });
    const withDistrict = place({ address: "Rua das Fábricas, 250, Centro" });

    expect(matchesShopeeSupplierAddress(withUnit, NEW_ADDRESS)).toBe(false);
    expect(matchesShopeeSupplierAddress(withDistrict, NEW_ADDRESS)).toBe(true);
  });
});

describe("almostSupplierDifferences", () => {
  const supplier = { ...NEW_ADDRESS, complement: "Galpão 2" };

  it("names what is off in the address closest to the supplier's", () => {
    const addresses = [
      OLD_PLACE,
      place({ address: "Rua das Fábricas, 25" }),
      place({ address: "Rua das Fábricas, 250 - Galpão 3" }),
    ];

    expect(almostSupplierDifferences(addresses, supplier)).toEqual(["complement"]);
  });

  it("names nothing when every shop address is somewhere else", () => {
    const sameZipOnly = place({ address: "Rua Antiga, 101" });

    expect(almostSupplierDifferences([OLD_PLACE, sameZipOnly], supplier)).toEqual([]);
    expect(almostSupplierDifferences([], supplier)).toEqual([]);
  });
});
