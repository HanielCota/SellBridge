import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { supplierProducts, suppliers } from "../schema/index.ts";
import { createTestDatabase, createTestTenants, testStoreInput } from "../testing/fixtures.ts";
import { createListingWithTargets } from "./listings.ts";
import { groupProducts } from "./product-groupings.ts";
import { upsertStoreConnection } from "./stores.ts";
import {
  getSellableCombinations,
  getSellableModelMembers,
  getSellableProducts,
  listSellableCatalog,
} from "./suppliers.ts";

const database = createTestDatabase();
const PAGE = { page: 1, pageSize: 50 };
const byText = (first: string, second: string) => first.localeCompare(second);
let supplierId = "";
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let storeId = "";

beforeAll(async () => {
  const [supplier] = await database
    .insert(suppliers)
    .values({ name: `Bolsas ${randomUUID()}`, niche: "Bolsas", state: "SP", city: "São Paulo" })
    .returning({ id: suppliers.id });
  if (supplier === undefined) {
    throw new Error("supplier not created");
  }
  supplierId = supplier.id;
  tenants = await createTestTenants(database, 1);
  storeId = (
    await upsertStoreConnection(database, {
      ...testStoreInput(tenant(), randomUUID()),
      supplierId,
    })
  ).id;
});

afterAll(async () => {
  await tenants.cleanup();
  await database.delete(suppliers).where(eq(suppliers.id, supplierId));
  await database.$client.end();
});

function tenant(): string {
  const id = tenants.ids[0];
  if (id === undefined) {
    throw new Error("tenant not created");
  }
  return id;
}

async function bag(code: string, color: string, values: { costCents: number; stock: number }) {
  const [row] = await database
    .insert(supplierProducts)
    .values({
      supplierId,
      sku: `${code}-${color.toUpperCase()}`,
      title: `BOLSA DE MAO ${code} - ${color}`,
      description: `Bolsa ${color}`,
      costCents: values.costCents,
      suggestedPriceCents: 4190,
      stock: values.stock,
      imageUrls: [`https://cdn.example.com/${code}-${color}.jpg`],
      fiscal: { ncm: "42022210", origin: 0, unit: "UN", netWeightGrams: 300 },
      reviewStatus: "approved",
    })
    .returning({ id: supplierProducts.id, title: supplierProducts.title });
  if (row === undefined) {
    throw new Error("product not created");
  }
  return row;
}

/** Three colours of one bag joined into a grid, as the supplier's grouping screen leaves them. */
async function bagModel() {
  const code = `B${randomUUID().slice(0, 6)}x`;
  const rows = [
    await bag(code, "Bege", { costCents: 2786, stock: 4 }),
    await bag(code, "Preto", { costCents: 2786, stock: 0 }),
    await bag(code, "Rose", { costCents: 2990, stock: 3 }),
  ];
  const modelTitle = `Bolsa de Mão ${code}`;
  const result = await groupProducts(database, {
    supplierId,
    groupedBy: "user-test",
    modelTitle,
    mainProductId: rows[0]?.id ?? "",
    products: rows.map((row) => ({
      productId: row.id,
      color: row.title.split(" - ")[1] ?? null,
      size: null,
    })),
  });
  if (!result.grouped) {
    throw new Error(`grouping refused: ${JSON.stringify(result.problems)}`);
  }
  return { code, modelTitle, ids: rows.map((row) => row.id) };
}

async function cardsMatching(search: string, includeModels = true) {
  const page = await listSellableCatalog(
    database,
    tenant(),
    { sort: "title", supplierId, search, publishedInStoreId: storeId, includeModels },
    PAGE,
  );
  return page.items;
}

describe("catalogue card of a colour grid", () => {
  it("shows a grid once, with the model's name, colours, stock and cost range", async () => {
    const model = await bagModel();

    const cards = await cardsMatching(model.code);

    expect(cards).toHaveLength(1);
    expect(cards[0]?.model).toMatchObject({
      title: model.modelTitle,
      options: 3,
      colors: 3,
      sizes: 0,
      stock: 7,
      minCostCents: 2786,
      maxCostCents: 2990,
    });
    expect(cards[0]?.model?.colorNames).toHaveLength(3);
    expect(cards[0]?.published).toBe(false);
    expect(await cardsMatching(model.code, false)).toEqual([]);
  });

  it("marks the card published when the reseller already lists one colour alone", async () => {
    const model = await bagModel();
    await createListingWithTargets(
      database,
      tenant(),
      {
        supplierProductId: model.ids[2] ?? "",
        title: "Bolsa rosê",
        description: "Texto",
        priceCents: 5990,
      },
      [storeId],
    );

    const cards = await cardsMatching(model.code);

    expect(cards[0]?.published).toBe(true);
  });

  it("keeps a grid's colours out of the one-by-one lookup and gives them through the model", async () => {
    const model = await bagModel();

    const alone = await getSellableProducts(database, tenant(), model.ids);
    const members = await getSellableModelMembers(database, tenant(), [
      (await cardsMatching(model.code))[0]?.model?.id ?? "",
    ]);

    expect(alone).toEqual([]);
    expect(
      members.map((member) => member.id).toSorted((first, second) => first.localeCompare(second)),
    ).toEqual(model.ids.toSorted((first, second) => first.localeCompare(second)));
    expect(
      members
        .map((member) => member.color ?? "")
        .toSorted((first, second) => first.localeCompare(second)),
    ).toEqual(["Bege", "Preto", "Rose"]);
  });

  it("finds every colour of a grid on its own when a sale is tied to its exact combination", async () => {
    const model = await bagModel();

    const found = await listSellableCatalog(
      database,
      tenant(),
      { sort: "title", supplierId, search: model.code, includeGridCombinations: true },
      PAGE,
    );
    const tied = await getSellableProducts(database, tenant(), model.ids, {
      includeClosedStores: true,
      includeGridCombinations: true,
    });

    expect(found.items.map((item) => item.color ?? "").toSorted(byText)).toEqual([
      "Bege",
      "Preto",
      "Rose",
    ]);
    expect(found.items.every((item) => item.model?.title === model.modelTitle)).toBe(true);
    expect(tied.map((product) => product.id).toSorted(byText)).toEqual(model.ids.toSorted(byText));
  });

  it("gives back only grid combinations when asked by product", async () => {
    const model = await bagModel();
    const loose = await bag(`L${randomUUID().slice(0, 6)}x`, "Azul", { costCents: 2000, stock: 2 });

    const combinations = await getSellableCombinations(database, tenant(), [
      ...model.ids,
      loose.id,
    ]);

    expect(combinations).toHaveLength(3);
    expect(combinations.map((row) => row.id)).not.toContain(loose.id);
  });

  it("leaves a product outside a grid as its own card", async () => {
    const code = `S${randomUUID().slice(0, 6)}x`;
    await bag(code, "Azul", { costCents: 2000, stock: 2 });

    const cards = await cardsMatching(code);

    expect(cards).toHaveLength(1);
    expect(cards[0]?.model).toBeNull();
  });
});
