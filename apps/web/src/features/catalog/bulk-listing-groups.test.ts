import { describe, expect, it } from "vitest";
import {
  assertCombinationsNotMixed,
  assertListingGroups,
  type GroupableProduct,
  sellableGroups,
  splitGroupedDrafts,
  splitModelGroups,
} from "./bulk-listing-groups";

const PINK_30 = "00000000-0000-4000-8000-000000000001";
const PINK_32 = "00000000-0000-4000-8000-000000000002";
const BLACK_30 = "00000000-0000-4000-8000-000000000003";
const SANDAL = "00000000-0000-4000-8000-000000000004";

function product(id: string, overrides: Partial<GroupableProduct> = {}): GroupableProduct {
  return {
    id,
    sku: `SKU-${id.slice(-1)}`,
    title: `Botinha ${id.slice(-1)}`,
    supplierId: "stockshopp",
    categorySlug: "botas-infantis",
    ...overrides,
  };
}

function catalog(...products: GroupableProduct[]): Map<string, GroupableProduct> {
  return new Map(products.map((entry) => [entry.id, entry]));
}

const BOOT_GROUP = {
  title: "Botinha Infantil Feminina",
  mainProductId: PINK_30,
  products: [
    { productId: PINK_30, color: "Rosa Bebê", size: "30/31" },
    { productId: PINK_32, color: "Rosa Bebê", size: "32/33" },
    { productId: BLACK_30, color: "Preta", size: "30/31" },
  ],
};

describe("assertListingGroups", () => {
  it("accepts a group of one supplier and category with distinct colours and sizes", () => {
    const products = catalog(product(PINK_30), product(PINK_32), product(BLACK_30));

    expect(() => assertListingGroups([BOOT_GROUP], products)).not.toThrow();
  });

  it("refuses the same product in two groups", () => {
    const products = catalog(product(PINK_30), product(PINK_32), product(BLACK_30));
    const second = { ...BOOT_GROUP, title: "Outra Botinha" };

    expect(() => assertListingGroups([BOOT_GROUP, second], products)).toThrow(
      /está em dois anúncios agrupados/,
    );
  });

  it("names the group and the product whose colour and size repeat another", () => {
    const products = catalog(product(PINK_30), product(PINK_32), product(BLACK_30));
    const repeated = {
      ...BOOT_GROUP,
      products: [
        { productId: PINK_30, color: "Rosa Bebê", size: "30/31" },
        { productId: PINK_32, color: "Rosa Bebê", size: "30/31" },
      ],
    };

    expect(() => assertListingGroups([repeated], products)).toThrow(
      /Anúncio "Botinha Infantil Feminina": Botinha \d/,
    );
  });

  it("refuses products of another category in the group", () => {
    const products = catalog(
      product(PINK_30),
      product(PINK_32),
      product(BLACK_30, { categorySlug: "sandalias" }),
    );

    expect(() => assertListingGroups([BOOT_GROUP], products)).toThrow(/categorias diferentes/);
  });
});

describe("sellableGroups", () => {
  const selected = new Set([PINK_30, PINK_32, BLACK_30]);

  it("refuses a group with a product the reseller did not select", () => {
    const products = catalog(product(PINK_30), product(PINK_32));

    expect(() => sellableGroups([BOOT_GROUP], new Set([PINK_30, PINK_32]), products)).toThrow(
      /não está na seleção/,
    );
  });

  it("leaves out a product that is no longer sold and keeps the rest of the group", () => {
    const products = catalog(product(PINK_32), product(BLACK_30));

    const [group] = sellableGroups([BOOT_GROUP], selected, products);

    expect(group?.products.map((entry) => entry.productId)).toEqual([PINK_32, BLACK_30]);
    expect(group?.mainProductId).toBe(PINK_32);
  });

  it("drops a group left with a single sellable product", () => {
    const products = catalog(product(BLACK_30));

    expect(sellableGroups([BOOT_GROUP], selected, products)).toEqual([]);
  });
});

describe("splitGroupedDrafts", () => {
  const drafts = [PINK_30, PINK_32, BLACK_30, SANDAL].map((supplierProductId) => ({
    supplierProductId,
    priceCents: 7990,
  }));

  it("keeps the group's products together with their colour and size and the rest alone", () => {
    const split = splitGroupedDrafts(drafts, [BOOT_GROUP]);

    expect(split.singles.map((draft) => draft.supplierProductId)).toEqual([SANDAL]);
    expect(split.groups).toEqual([
      {
        title: "Botinha Infantil Feminina",
        drafts: [
          { supplierProductId: PINK_30, priceCents: 7990, color: "Rosa Bebê", size: "30/31" },
          { supplierProductId: PINK_32, priceCents: 7990, color: "Rosa Bebê", size: "32/33" },
          { supplierProductId: BLACK_30, priceCents: 7990, color: "Preta", size: "30/31" },
        ],
      },
    ]);
  });

  it("publishes alone the one product left of a group whose others were skipped", () => {
    const left = drafts.filter((draft) => draft.supplierProductId !== PINK_32);
    const pair = { ...BOOT_GROUP, products: BOOT_GROUP.products.slice(0, 2) };

    const split = splitGroupedDrafts(left, [pair]);

    expect(split.groups).toEqual([]);
    expect(split.singles.map((draft) => draft.supplierProductId)).toEqual([
      PINK_30,
      BLACK_30,
      SANDAL,
    ]);
  });
});

describe("assertCombinationsNotMixed", () => {
  const BOOT_MODEL = { modelId: "boot-model", title: "Botinha Rosa Bebê 30/31" };

  it("accepts a model's combinations sent together as one group", () => {
    const models = new Map([
      [PINK_30, BOOT_MODEL],
      [PINK_32, BOOT_MODEL],
      [BLACK_30, BOOT_MODEL],
    ]);

    expect(() => assertCombinationsNotMixed([BOOT_GROUP], models)).not.toThrow();
  });

  it("refuses a combination joined with a product outside its model", () => {
    const models = new Map([
      [PINK_30, BOOT_MODEL],
      [PINK_32, BOOT_MODEL],
    ]);

    expect(() => assertCombinationsNotMixed([BOOT_GROUP], models)).toThrow(
      '"Botinha Rosa Bebê 30/31" é uma cor ou um tamanho de um modelo',
    );
  });
});

describe("splitModelGroups", () => {
  it("sends a model card's combinations to the grid and keeps name-joined groups apart", () => {
    const models = new Map([
      [PINK_30, { modelId: "boot-model" }],
      [PINK_32, { modelId: "boot-model" }],
      [BLACK_30, { modelId: "boot-model" }],
    ]);
    const byName = {
      ...BOOT_GROUP,
      title: "Sandália",
      products: [{ productId: SANDAL, color: "Azul", size: null }],
    };

    const split = splitModelGroups([BOOT_GROUP, byName], models);

    expect(split.modelGroups).toEqual([
      { modelId: "boot-model", productIds: [PINK_30, PINK_32, BLACK_30] },
    ]);
    expect(split.otherGroups).toEqual([byName]);
  });

  it("sends the only size she kept of a model through that model's grid", () => {
    const models = new Map([[PINK_30, { modelId: "boot-model" }]]);

    const split = splitModelGroups([], models);

    expect(split.modelGroups).toEqual([{ modelId: "boot-model", productIds: [PINK_30] }]);
    expect(split.otherGroups).toEqual([]);
  });
});
