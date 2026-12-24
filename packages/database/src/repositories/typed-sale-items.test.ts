import { describe, expect, it } from "vitest";
import { compareSaleItems, type SyncedItem, type TypedItem } from "./typed-sale-items.ts";

function typed(id: string, supplierProductId: string, quantity = 1): TypedItem {
  return { id, supplierProductId, title: id, quantity };
}

function synced(ad: string, supplierProductId: string | null, quantity = 1): SyncedItem {
  return {
    externalListingId: ad,
    title: ad,
    quantity,
    unitPriceCents: 1000,
    listingTargetId: null,
    supplierProductId,
  };
}

describe("compareSaleItems", () => {
  it("pairs the same products whatever their order", () => {
    const result = compareSaleItems(
      [typed("first", "bag"), typed("second", "shoe")],
      [synced("ad-shoe", "shoe"), synced("ad-bag", "bag")],
    );

    expect(result.same).toBe(true);
    expect(
      Object.fromEntries(
        result.pairs.map((pair) => [pair.typed.id, pair.synced.externalListingId]),
      ),
    ).toEqual({ first: "ad-bag", second: "ad-shoe" });
  });

  it("tells another quantity of the same product apart", () => {
    const result = compareSaleItems([typed("a", "bag")], [synced("ad-bag", "bag", 2)]);

    expect(result).toEqual({ same: false, allKnown: true, pairs: [] });
  });

  it("tells a product the store did not sell apart", () => {
    const result = compareSaleItems(
      [typed("a", "bag"), typed("b", "shoe")],
      [synced("ad-bag", "bag")],
    );

    expect(result.same).toBe(false);
    expect(result.pairs).toHaveLength(1);
  });

  it("takes the one unknown ad left as the one typed item left", () => {
    const result = compareSaleItems(
      [typed("a", "bag"), typed("b", "shoe")],
      [synced("ad-bag", "bag"), synced("unknown", null)],
    );

    expect(result.same).toBe(true);
    expect(result.allKnown).toBe(false);
    expect(result.pairs).toHaveLength(2);
  });

  it("does not guess between two unknown ads", () => {
    const result = compareSaleItems(
      [typed("a", "bag"), typed("b", "shoe")],
      [synced("unknown-1", null), synced("unknown-2", null)],
    );

    expect(result).toEqual({ same: false, allKnown: false, pairs: [] });
  });
});
