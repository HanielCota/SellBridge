import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { supplierProducts } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenants,
  testStoreInput,
} from "../testing/fixtures.ts";
import { createListingWithTargets } from "./listings.ts";
import { listStoreCatalog } from "./store-catalog.ts";
import { assignStoreSupplier } from "./store-suppliers.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
const PAGE = { page: 1, pageSize: 24 };
const GRID_ON = { sort: "best_sellers" as const, includeModels: true };
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let tenantId = "";
let storeId = "";
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
const bagIds: string[] = [];

async function addBag(
  suffix: string,
  colour: string,
  costCents: number,
  model = "BOLSA DE MAO",
): Promise<string> {
  const [bag] = await database
    .insert(supplierProducts)
    .values({
      supplierId: supplier.supplierId,
      sku: `${model.replaceAll(" ", "")}-${colour}-${costCents}-${suffix}`,
      title: `${model} - ${colour}`,
      costCents,
      suggestedPriceCents: 4190,
      stock: 10,
    })
    .returning({ id: supplierProducts.id });
  if (bag === undefined) throw new Error("bolsa não criada");
  return bag.id;
}

async function catalog(filters: Record<string, unknown> = {}) {
  const result = await listStoreCatalog(
    database,
    tenantId,
    { storeId, filters: { ...GRID_ON, ...filters } },
    PAGE,
  );
  return result.products.items;
}

async function publish(productId: string): Promise<void> {
  await createListingWithTargets(
    database,
    tenantId,
    {
      supplierProductId: productId,
      title: "Bolsa de mão",
      description: "Bolsa de mão para o anúncio de teste do catálogo.",
      priceCents: 4190,
    },
    [storeId],
  );
}

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  const suffix = tenants.ids[0] ?? "";
  tenantId = suffix;
  supplier = await createTestSupplierProduct(database, {
    sku: `TIARA-${suffix}`,
    title: "Tiara bebê com laço",
    costCents: 994,
    suggestedPriceCents: 1590,
  });
  bagIds.push(
    await addBag(suffix, "BEGE", 2786),
    await addBag(suffix, "PRETO", 2786),
    await addBag(suffix, "ROSÊ", 2786),
  );
  // The same colour twice: two different bags that happen to share a name.
  await addBag(suffix, "BEGE", 3000, "MOCHILA");
  await addBag(suffix, "bege ", 3100, "MOCHILA");
  ({ id: storeId } = await upsertStoreConnection(
    database,
    testStoreInput(tenantId, `loose-${suffix}`),
  ));
  await assignStoreSupplier(database, {
    tenantId,
    storeConnectionId: storeId,
    supplierId: supplier.supplierId,
  });
});

afterAll(async () => {
  await tenants.cleanup();
  await supplier.cleanup();
});

describe("listStoreCatalog with loose colours of one model", () => {
  it("shows the loose colours of one model as one card", async () => {
    const items = await catalog({ search: "bolsa" });

    expect(items).toHaveLength(1);
    const bag = items.find((item) => item.looseGroup != null);
    expect(bag?.looseGroup?.productIds.toSorted()).toEqual(bagIds.toSorted());
    expect(bag?.looseGroup?.titles).toEqual([
      "BOLSA DE MAO - BEGE",
      "BOLSA DE MAO - PRETO",
      "BOLSA DE MAO - ROSÊ",
    ]);
    expect(bag?.looseGroup?.stock).toBe(30);
  });

  it("keeps one card per product while grids are off", async () => {
    const items = await catalog({ includeModels: false });

    expect(items).toHaveLength(6);
    expect(items.every((item) => item.looseGroup == null)).toBe(true);
  });

  it("keeps a card per product when a name repeats the same colour", async () => {
    const items = await catalog({ search: "mochila" });

    expect(items).toHaveLength(2);
    expect(items.every((item) => item.looseGroup == null)).toBe(true);
  });

  it("leads a search with the colour that matches it", async () => {
    const items = await catalog({ search: "rosê" });

    expect(items.map((item) => item.title)).toEqual(["BOLSA DE MAO - ROSÊ"]);
  });

  it("marks the card published only once every colour is listed", async () => {
    const [first, ...rest] = bagIds;
    if (first === undefined) throw new Error("sem bolsas");
    await publish(first);

    const partly = await catalog({ unpublishedOnly: true });
    for (const productId of rest) {
      await publish(productId);
    }
    const all = await catalog();

    expect(partly.some((item) => item.looseGroup != null && !item.published)).toBe(true);
    expect(all.find((item) => item.looseGroup != null)?.published).toBe(true);
  });
});
