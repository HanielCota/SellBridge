import { describe, expect, it } from "vitest";
import {
  bulkListingSlots,
  listingGroupProblems,
  listingGroupSchema,
  MAX_SHOPEE_OPTIONS_PER_VARIATION,
  planListingGroups,
  type ListingGroupProduct,
  type SelectedProduct,
} from "./listing-grouping.ts";

const STOCKSHOPP = "supplier-stockshopp";
const OTHER_SUPPLIER = "supplier-other";
const BOOTS = "category-boots";

function selected(overrides: Partial<SelectedProduct> & Pick<SelectedProduct, "id" | "title">) {
  return {
    sku: `SKU-${overrides.id}`,
    categoryId: BOOTS,
    completeness: 1,
    supplierId: STOCKSHOPP,
    ...overrides,
  } satisfies SelectedProduct;
}

function groupProduct(
  overrides: Partial<ListingGroupProduct> & Pick<ListingGroupProduct, "productId">,
): ListingGroupProduct {
  return {
    sku: `SKU-${overrides.productId}`,
    supplierId: STOCKSHOPP,
    categoryId: BOOTS,
    color: "Rosa Bebê",
    size: "30/31",
    ...overrides,
  };
}

describe("planListingGroups", () => {
  it("joins the sizes and colours a supplier registered as separate products", () => {
    const products = [
      selected({ id: "a", title: "BOTINHA INFANTIL FEMININA COM VELUDO - ROSA BEBÊ 30/31" }),
      selected({ id: "b", title: "BOTINHA INFANTIL FEMININA COM VELUDO - ROSA BEBÊ 32/33" }),
      selected({ id: "c", title: "BOTINHA INFANTIL FEMININA COM VELUDO - PINK 26/27" }),
    ];

    const plan = planListingGroups(products);

    expect(plan.singles).toEqual([]);
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0]?.title).toBe("BOTINHA INFANTIL FEMININA COM VELUDO");
    expect(
      plan.groups[0]?.products.map(({ product, color, size }) => [product.id, color, size]),
    ).toEqual(
      expect.arrayContaining([
        ["a", "ROSA BEBÊ", "30/31"],
        ["b", "ROSA BEBÊ", "32/33"],
        ["c", "PINK", "26/27"],
      ]),
    );
  });

  it("groups products whose codes start differently, since the reseller picked them together", () => {
    const products = [
      selected({ id: "a", sku: "ABC1", title: "Chinelo Kit Praia com Bolsa - Bege 33/34" }),
      selected({ id: "b", sku: "XYZ2", title: "Chinelo Kit Praia com Bolsa - Bege 35/36" }),
    ];

    const plan = planListingGroups(products);

    expect(plan.groups).toHaveLength(1);
  });

  it("keeps two models of the same selection in two listings", () => {
    const products = [
      selected({ id: "a", title: "Botinha Infantil - Pink 26/27" }),
      selected({ id: "b", title: "Botinha Infantil - Pink 28/29" }),
      selected({ id: "c", title: "Chinelo Kit Praia - Bege 33/34" }),
      selected({ id: "d", title: "Chinelo Kit Praia - Bege 35/36" }),
    ];

    const plan = planListingGroups(products);

    expect(plan.groups.map((group) => group.products.length)).toEqual([2, 2]);
  });

  it("never joins products of different suppliers", () => {
    const products = [
      selected({ id: "a", title: "Botinha Infantil - Pink 26/27" }),
      selected({ id: "b", title: "Botinha Infantil - Pink 28/29", supplierId: OTHER_SUPPLIER }),
    ];

    const plan = planListingGroups(products);

    expect(plan.groups).toEqual([]);
    expect(plan.singles.map((product) => product.id)).toEqual(["a", "b"]);
  });

  it("publishes alone a product whose name has no colour or size to read", () => {
    const products = [
      selected({ id: "a", title: "Botinha Infantil - Pink 26/27" }),
      selected({ id: "b", title: "Botinha Infantil - Pink 28/29" }),
      selected({ id: "c", title: "Relógio Digital Esportivo" }),
    ];

    const plan = planListingGroups(products);

    expect(plan.singles.map((product) => product.id)).toEqual(["c"]);
  });

  it("does not join products of different categories", () => {
    const products = [
      selected({ id: "a", title: "Botinha Infantil - Pink 26/27" }),
      selected({ id: "b", title: "Botinha Infantil - Pink 28/29", categoryId: "category-other" }),
    ];

    const plan = planListingGroups(products);

    expect(plan.groups).toEqual([]);
  });
});

describe("listingGroupProblems", () => {
  const valid = {
    title: "Botinha Infantil Feminina com Veludo",
    mainProductId: "first",
    products: [
      groupProduct({ productId: "first", size: "30/31" }),
      groupProduct({ productId: "second", size: "32/33" }),
    ],
  };

  it("finds nothing in a group the reseller can publish", () => {
    const problems = listingGroupProblems(valid);

    expect(problems).toEqual({ general: [], byProduct: {} });
  });

  it("points at the product whose colour and size repeat another one", () => {
    const products = [
      groupProduct({ productId: "first", sku: "BOT-01" }),
      groupProduct({ productId: "second", sku: "BOT-02" }),
    ];

    const problems = listingGroupProblems({ ...valid, products });

    expect(problems.byProduct).toEqual({
      second: [
        "Rosa Bebê 30/31 já está em outro produto deste anúncio: corrija a cor ou o tamanho",
      ],
    });
  });

  it("asks for the colour the system could not read when the others have one", () => {
    const products = [
      groupProduct({ productId: "first" }),
      groupProduct({ productId: "second", color: null, size: "32/33" }),
    ];

    const problems = listingGroupProblems({ ...valid, products });

    expect(problems.byProduct).toEqual({ second: ["Informe a cor, como nos outros produtos"] });
  });

  it("refuses products of two suppliers in one listing", () => {
    const products = [
      groupProduct({ productId: "first" }),
      groupProduct({ productId: "second", size: "32/33", supplierId: OTHER_SUPPLIER }),
    ];

    const problems = listingGroupProblems({ ...valid, products });

    expect(problems.general).toEqual([
      "Junte só produtos do mesmo fornecedor: cada fornecedor envia os próprios produtos",
    ]);
  });

  it("refuses more sizes than Shopee shows in one listing", () => {
    const count = MAX_SHOPEE_OPTIONS_PER_VARIATION + 1;
    const products = Array.from({ length: count }, (_, index) =>
      groupProduct({ productId: `p${index}`, size: String(20 + index) }),
    );

    const problems = listingGroupProblems({ ...valid, mainProductId: "p0", products });

    expect(problems.general).toEqual([
      `A Shopee aceita até ${MAX_SHOPEE_OPTIONS_PER_VARIATION} tamanhos num anúncio (marcados: ${count}). Separe em dois anúncios.`,
    ]);
  });

  it("refuses a single product and a main product outside the group", () => {
    const problems = listingGroupProblems({
      ...valid,
      mainProductId: "z",
      products: [groupProduct({ productId: "first" })],
    });

    expect(problems.general).toEqual([
      "Deixe pelo menos 2 produtos no anúncio",
      "Escolha o produto principal entre os do anúncio",
    ]);
  });

  it("refuses a title shorter than marketplaces accept", () => {
    const problems = listingGroupProblems({ ...valid, title: "Bota" });

    expect(problems.general).toEqual(["O título deve ter ao menos 10 caracteres"]);
  });
});

describe("listingGroupSchema", () => {
  it("reads an empty colour as none", () => {
    const parsed = listingGroupSchema.parse({
      title: "Botinha Infantil Feminina",
      mainProductId: "5f8d0d55-9b8e-4a53-9a63-1d2b7c3e4f51",
      products: [
        { productId: "5f8d0d55-9b8e-4a53-9a63-1d2b7c3e4f51", color: " ", size: "30/31" },
        { productId: "0b1e2f3a-4c5d-4e6f-8a9b-0c1d2e3f4a5b", color: "Pink", size: "32/33" },
      ],
    });

    expect(parsed.products[0]?.color).toBeNull();
  });
});

function isShopee(storeId: string): boolean {
  return storeId.startsWith("shopee");
}

describe("bulkListingSlots", () => {
  it("counts a group once on each Shopee store and once per product elsewhere", () => {
    const both = { storeConnectionIds: ["shopee-1", "mercado-livre-1"] };

    const slots = bulkListingSlots({
      singles: [{ storeConnectionIds: ["shopee-1"] }],
      groups: [[both, both, both]],
      isShopee,
    });

    expect(slots).toBe(1 + 1 + 3);
  });

  it("counts a Shopee store where only one product of the group is left as one listing", () => {
    const slots = bulkListingSlots({
      singles: [],
      groups: [[{ storeConnectionIds: ["shopee-1"] }, { storeConnectionIds: [] }]],
      isShopee,
    });

    expect(slots).toBe(1);
  });
});
