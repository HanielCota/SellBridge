import { describe, expect, it } from "vitest";
import { isOutOfStock, planBulkPublish, type BulkPublishProduct } from "./bulk-publish-plan.ts";

const valid: BulkPublishProduct = {
  id: "p-valid",
  title: "Garrafa térmica de aço inox 1 litro",
  description: "Mantém a bebida quente por 12 horas e gelada por 24 horas.",
  stock: 12,
};

const STORE_A = "store-a";
const STORE_B = "store-b";
const NOTHING_LISTED = new Map<string, Set<string>>();

function plan(
  products: BulkPublishProduct[],
  requestedIds = products.map((product) => product.id),
  listedStores: ReadonlyMap<string, ReadonlySet<string>> = NOTHING_LISTED,
) {
  return planBulkPublish({
    requestedIds,
    products,
    storeIds: [STORE_A],
    listedStores,
    safetyUnits: 0,
  });
}

function planFor(storeIds: string[], listedStores: ReadonlyMap<string, ReadonlySet<string>>) {
  return planBulkPublish({
    requestedIds: [valid.id],
    products: [valid],
    storeIds,
    listedStores,
    safetyUnits: 0,
  });
}

describe("isOutOfStock", () => {
  it("counts the safety units the sync keeps off the marketplaces", () => {
    expect(isOutOfStock(0, 0)).toBe(true);
    expect(isOutOfStock(1, 0)).toBe(false);
    expect(isOutOfStock(2, 2)).toBe(true);
    expect(isOutOfStock(3, 2)).toBe(false);
  });
});

describe("planBulkPublish", () => {
  it("publishes the valid products with the same title and description rules as one at a time", () => {
    expect(plan([valid])).toEqual({
      drafts: [
        {
          supplierProductId: "p-valid",
          title: "Garrafa térmica de aço inox 1 litro",
          description: valid.description,
          storeConnectionIds: [STORE_A],
        },
      ],
      skipped: [],
    });
  });

  it("says why each product was left out, in the order they were asked", () => {
    const result = plan(
      [
        { ...valid, id: "p-published" },
        { ...valid, id: "p-empty", stock: 0 },
        { ...valid, id: "p-title", title: "Curto" },
        { ...valid, id: "p-description", description: "Pouco texto" },
        valid,
      ],
      ["p-published", "p-empty", "p-title", "p-gone", "p-description", "p-valid"],
      new Map([["p-published", new Set([STORE_A])]]),
    );
    expect(result.drafts.map((draft) => draft.supplierProductId)).toEqual(["p-valid"]);
    expect(result.skipped).toEqual([
      { productId: "p-published", title: valid.title, reason: "already_published" },
      { productId: "p-empty", title: valid.title, reason: "out_of_stock" },
      { productId: "p-title", title: "Curto", reason: "invalid_title" },
      { productId: "p-gone", title: null, reason: "unavailable" },
      { productId: "p-description", title: valid.title, reason: "invalid_description" },
    ]);
  });

  it("keeps the safety units out of what can be published", () => {
    const result = planBulkPublish({
      requestedIds: ["p-valid"],
      products: [{ ...valid, stock: 2 }],
      storeIds: [STORE_A],
      listedStores: NOTHING_LISTED,
      safetyUnits: 2,
    });
    expect(result.drafts).toEqual([]);
    expect(result.skipped[0]?.reason).toBe("out_of_stock");
  });

  it("asks each product once, however often it was picked", () => {
    const result = plan([valid], ["p-valid", "p-valid"]);
    expect(result.drafts).toHaveLength(1);
    expect(result.skipped).toEqual([]);
  });

  it("publishes a product listed in another store to the chosen store", () => {
    const result = planFor([STORE_B], new Map([[valid.id, new Set([STORE_A])]]));

    expect(result.skipped).toEqual([]);
    expect(result.drafts.map((draft) => draft.storeConnectionIds)).toEqual([[STORE_B]]);
  });

  it("refuses a product again in the store that already lists it", () => {
    const result = planFor([STORE_A], new Map([[valid.id, new Set([STORE_A])]]));

    expect(result.drafts).toEqual([]);
    expect(result.skipped).toEqual([
      { productId: valid.id, title: valid.title, reason: "already_published" },
    ]);
  });

  it("sends a batch for two stores only to the store that does not list the product yet", () => {
    const result = planFor([STORE_A, STORE_B], new Map([[valid.id, new Set([STORE_A])]]));

    expect(result.skipped).toEqual([]);
    expect(result.drafts.map((draft) => draft.storeConnectionIds)).toEqual([[STORE_B]]);
  });

  it("sends a product listed nowhere to every chosen store", () => {
    const result = planFor([STORE_A, STORE_B], NOTHING_LISTED);

    expect(result.drafts.map((draft) => draft.storeConnectionIds)).toEqual([[STORE_A, STORE_B]]);
  });
});
