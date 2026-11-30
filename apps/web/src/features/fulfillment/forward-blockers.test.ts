import { describe, expect, it } from "vitest";
import { forwardBlockers, onlyLinkableBlockers, type ForwardItem } from "./forward-blockers";

const linked: ForwardItem = {
  title: "Camiseta básica",
  supplierId: "supplier-1",
  supplierName: "Malhas Sul",
  supplierActive: true,
  linkable: false,
};

describe("forwardBlockers", () => {
  it("finds nothing when every item has an active supplier", () => {
    expect(forwardBlockers([linked])).toEqual([]);
  });

  it("names an item no longer tied to a SellBridge product", () => {
    const blockers = forwardBlockers([
      linked,
      {
        title: "Boné",
        supplierId: null,
        supplierName: null,
        supplierActive: null,
        linkable: false,
      },
    ]);

    expect(blockers).toEqual([
      "“Boné” não está ligado a um produto do SellBridge: o fornecedor apagou o produto ou o anúncio foi criado fora daqui.",
    ]);
  });

  it("points to choosing the product when the item came from an outside Shopee ad", () => {
    const blockers = forwardBlockers([
      { ...linked, title: "Kit Chinelo", supplierId: null, linkable: true },
    ]);

    expect(blockers).toEqual([
      "“Kit Chinelo” foi vendido por um anúncio criado direto na Shopee. Toque em “Escolher o produto” ao lado do item e diga qual produto do catálogo é este.",
    ]);
  });

  it("names the deactivated supplier of an item", () => {
    const blockers = forwardBlockers([{ ...linked, supplierActive: false }]);

    expect(blockers).toEqual([
      "O fornecedor de “Camiseta básica” (Malhas Sul) foi desativado e não recebe pedidos.",
    ]);
  });

  it("asks for support when the order came without items", () => {
    expect(forwardBlockers([])).toHaveLength(1);
  });
});

describe("onlyLinkableBlockers", () => {
  const outsideAd: ForwardItem = {
    ...linked,
    title: "Kit Chinelo",
    supplierId: null,
    linkable: true,
  };

  it("is true when every stuck item can be tied to a product on the order", () => {
    expect(onlyLinkableBlockers([linked, outsideAd])).toBe(true);
  });

  it("is false when another item's supplier was deactivated", () => {
    expect(onlyLinkableBlockers([outsideAd, { ...linked, supplierActive: false }])).toBe(false);
  });

  it("is false when the order came without items", () => {
    expect(onlyLinkableBlockers([])).toBe(false);
  });
});
