import { describe, expect, it } from "vitest";
import { forwardLabelSource } from "./typed-sale-label";

const typed = { manualSale: true, marketplace: "shopee" };
const bag = { supplierId: "atelie", catalogKind: "supplier" } as const;
const shoe = { supplierId: "calcados", catalogKind: "supplier" } as const;
const own = { supplierId: "mine", catalogKind: "seller" } as const;

describe("forwardLabelSource", () => {
  it("takes the label from the connected store", () => {
    const sale = { order: { ...typed, manualSale: false }, items: [bag] };

    expect(forwardLabelSource(sale)).toBe("store");
  });

  it.each([
    ["one supplier, even with two products", [bag, bag], "required"],
    ["two suppliers", [bag, shoe], "per_parcel"],
    ["a supplier and the reseller", [bag, own], "per_parcel"],
    ["the reseller alone", [own], "own_shipping"],
  ] as const)("on a typed sale shipped by %s", (_case, items, source) => {
    expect(forwardLabelSource({ order: typed, items })).toBe(source);
  });
});
