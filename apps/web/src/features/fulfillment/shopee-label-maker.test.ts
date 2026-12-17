import { describe, expect, it } from "vitest";
import { hasSupplierItem, shopeeLabelMaker } from "./shopee-label-maker";

const own = { catalogKind: "seller" } as const;
const supplier = { catalogKind: "supplier" } as const;
const notLinked = { catalogKind: null } as const;

describe("shopeeLabelMaker", () => {
  it("lets the reseller issue the label when they ship every parcel", () => {
    const maker = shopeeLabelMaker({ items: [own], shipments: [own] });

    expect(maker).toBe("reseller");
  });

  it("leaves the label to the supplier when a supplier ships the order", () => {
    const maker = shopeeLabelMaker({ items: [supplier], shipments: [supplier] });

    expect(maker).toBe("supplier");
  });

  it("leaves the label to the supplier when the order mixes an own parcel and a supplier's", () => {
    const maker = shopeeLabelMaker({ items: [own, supplier], shipments: [own, supplier] });

    expect(maker).toBe("supplier");
  });

  it("lets the reseller issue the label of an own-items order not sent yet", () => {
    const maker = shopeeLabelMaker({ items: [own, own], shipments: [] });

    expect(maker).toBe("reseller");
  });

  it("waits for the forward form when an order not sent yet has a supplier's item", () => {
    const maker = shopeeLabelMaker({ items: [own, supplier], shipments: [] });

    expect(maker).toBe("not_forwarded");
  });

  it("waits for the forward form when an item is not linked to a product", () => {
    const maker = shopeeLabelMaker({ items: [notLinked], shipments: [] });

    expect(maker).toBe("not_forwarded");
  });
});

describe("hasSupplierItem", () => {
  it("is true when an item is linked to a supplier's product", () => {
    expect(hasSupplierItem([own, supplier])).toBe(true);
  });

  it("is false for only the reseller's own items and items not linked", () => {
    expect(hasSupplierItem([own, notLinked])).toBe(false);
  });
});
