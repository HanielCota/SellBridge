import { listSellableCatalog } from "@sellbridge/database/repositories";
import { productModelColors, productModels, supplierProducts } from "@sellbridge/database/schema";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenants,
} from "@sellbridge/database/testing";
import { sellableCatalogSearchSchema } from "@sellbridge/shared/schemas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { productSearchQuery } from "./product-search-query";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;

const LONG_TITLE = `Kit ${"organizador dobrável multiuso ".repeat(6)}premium`;

/** Names the search box and the database could read differently, each one its own card. */
const AWKWARD_TITLES = [
  "Kit 2 pares botinha infantil 100% algodão_macio",
  "Chave ½ polegada aço ﬁno Ø10 – cromada",
  'Caneca "É hoje" 350ml (branca/preta) \\ presente',
  "Tiara bebe\u0302 lac\u0327o rosa grande",
  "✨🎀✨",
  "Bolsa",
  LONG_TITLE,
];

async function addProduct(input: {
  sku: string;
  title: string;
  modelId?: string;
  color?: string;
}): Promise<string> {
  const [row] = await database
    .insert(supplierProducts)
    .values({
      ...input,
      supplierId: supplier.supplierId,
      costCents: 1000,
      suggestedPriceCents: 2000,
      stock: 10,
    })
    .returning({ id: supplierProducts.id });
  if (row === undefined) throw new Error(`product not created: ${input.title}`);
  return row.id;
}

function supplierCards(tenantId: string, search?: string) {
  return listSellableCatalog(
    database,
    tenantId,
    { includeModels: true, supplierIds: [supplier.supplierId], search, sort: "title" },
    { page: 1, pageSize: 48 },
  );
}

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  const suffix = tenants.ids[0] ?? "";
  supplier = await createTestSupplierProduct(database, {
    sku: `BASE-${suffix}`,
    title: "Produto de base do fornecedor",
    costCents: 1000,
    suggestedPriceCents: 2000,
  });
  for (const [index, title] of AWKWARD_TITLES.entries()) {
    await addProduct({ sku: `AWK-${index}-${suffix}`, title });
  }
  for (const color of ["BEGE", "PRETO", "ROSÊ"]) {
    await addProduct({ sku: `LOOSE-${color}-${suffix}`, title: `CARTEIRA DE COURO - ${color}` });
  }
  const [model] = await database
    .insert(productModels)
    // Renamed after its colours were created: "Nova" is in no colour's own name.
    .values({
      supplierId: supplier.supplierId,
      code: "MOCHILA",
      title: "Mochila Escolar Nova Coleção",
    })
    .returning({ id: productModels.id });
  if (model === undefined) throw new Error("model not created");
  for (const [index, color] of ["Azul", "Verde"].entries()) {
    await database
      .insert(productModelColors)
      .values({ modelId: model.id, name: color, position: index });
    await addProduct({
      sku: `GRID-${color}-${suffix}`,
      title: `Mochila escolar reforçada - ${color}`,
      modelId: model.id,
      color,
    });
  }
});

afterAll(async () => {
  await supplier.cleanup();
  await tenants.cleanup();
});

describe("productSearchQuery", () => {
  it("finds every card of the supplier by its own search, grouped and awkward names too", async () => {
    const tenantId = tenants.ids[0] ?? "";
    const { items } = await supplierCards(tenantId);

    const lost: string[] = [];
    for (const item of items) {
      const { query } = sellableCatalogSearchSchema.parse({ query: productSearchQuery(item) });
      const found = await supplierCards(tenantId, query);
      if (query === undefined || !found.items.some((card) => card.id === item.id)) {
        lost.push(item.title);
      }
    }

    // The base product, each awkward name, the loose colours' card and the model's card.
    expect(items).toHaveLength(AWKWARD_TITLES.length + 3);
    expect(lost).toEqual([]);
  });

  it("narrows a name of one word to the product by its code", async () => {
    const tenantId = tenants.ids[0] ?? "";
    const { items } = await supplierCards(tenantId);
    const bag = items.find((item) => item.title === "Bolsa");
    if (bag === undefined) throw new Error("bag not listed");

    expect(productSearchQuery(bag)).toBe(`Bolsa ${bag.sku}`);
  });

  it("cuts a long name between words, inside what the search accepts", async () => {
    const tenantId = tenants.ids[0] ?? "";
    const { items } = await supplierCards(tenantId);
    const kit = items.find((item) => item.title === LONG_TITLE);
    if (kit === undefined) throw new Error("kit not listed");

    const query = productSearchQuery(kit) ?? "";

    expect(query.length).toBeLessThanOrEqual(100);
    expect(LONG_TITLE.startsWith(`${query} `)).toBe(true);
  });
});
