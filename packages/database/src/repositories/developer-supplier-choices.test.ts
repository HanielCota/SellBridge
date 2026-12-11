import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";
import { supplierProducts } from "../schema/index.ts";
import { createTestDatabase, createTestSupplierProduct } from "../testing/fixtures.ts";
import {
  listDeveloperSupplierChoices,
  listLooseSupplierProducts,
  resolveDeveloperSupplierChoices,
} from "./developer-supplier-choices.ts";
import { createProductModel } from "./product-models.ts";

const database = createTestDatabase();

afterAll(async () => database.$client.end());

it("paginates by model and resolves retired combination IDs to the available grid", async () => {
  const standalone = await createTestSupplierProduct(database, {
    sku: randomUUID(),
    title: "Zíper",
    costCents: 200,
    suggestedPriceCents: 500,
  });
  const { supplierId } = standalone;

  try {
    const { modelId, combinationIds } = await createProductModel(database, {
      supplierId,
      reviewStatus: "approved",
      values: {
        title: "Bolsa",
        description: "Bolsa de tecido",
        categoryId: null,
        imageUrls: [],
        mercadoLivreAttributes: {},
        mercadoLivreCategoryId: null,
        mercadoLivreCategoryName: null,
        warrantyType: null,
        warrantyDays: null,
        videoUrl: null,
        madeToOrderDays: null,
        carrierOnly: false,
        fiscal: { ncm: "42022210", origin: 0, unit: "UN", netWeightGrams: 400 },
      },
      grid: {
        sizes: [],
        colors: ["Rosa", "Preto", "Branco"].map((name) => ({ name, imageUrls: [] })),
        combinations: ["Rosa", "Preto", "Branco"].map((color) => ({
          color,
          size: null,
          sku: randomUUID(),
          gtin: null,
          costCents: 1000,
          suggestedPriceCents: 2000,
          stock: 4,
          netWeightGrams: null,
        })),
      },
    });
    const [retired = "", kept = ""] = combinationIds;
    await database
      .update(supplierProducts)
      .set({ active: false, suggestedPriceCents: 3000 })
      .where(eq(supplierProducts.id, retired));
    await database
      .update(supplierProducts)
      .set({ suggestedPriceCents: 2500 })
      .where(eq(supplierProducts.id, kept));

    const [first, second, resolved] = await Promise.all([
      listDeveloperSupplierChoices(database, supplierId, { page: 1, pageSize: 1 }),
      listDeveloperSupplierChoices(database, supplierId, { page: 2, pageSize: 1 }),
      resolveDeveloperSupplierChoices(database, supplierId, [retired, kept, modelId, randomUUID()]),
    ]);

    expect(first).toMatchObject({
      total: 2,
      totalPages: 2,
      items: [{ id: modelId, title: "Bolsa", stock: 8 }],
    });
    expect(first.items[0]?.variations).toHaveLength(2);
    expect(first.items[0]?.variations.map(({ id }) => id)).not.toContain(retired);
    expect(second.items).toMatchObject([
      { id: standalone.productId, hasVariations: false, variations: [] },
    ]);
    expect(resolved).toEqual(
      [retired, kept, modelId].map((requestedId) => ({
        requestedId,
        product: {
          id: modelId,
          title: "Bolsa",
          description: "Bolsa de tecido",
          hasVariations: true,
          suggestedPriceCents: 2500,
          stock: 8,
        },
      })),
    );
  } finally {
    await standalone.cleanup();
  }
});

it("lists the loose products a reseller may sell, without grids or drafts", async () => {
  const azul36 = await createTestSupplierProduct(database, {
    sku: `017-${randomUUID()}`,
    title: "Chinelo Slin - Azul 36",
    costCents: 1000,
    suggestedPriceCents: 2500,
  });
  const { supplierId } = azul36;

  try {
    const [azul37, draft] = await database
      .insert(supplierProducts)
      .values([
        {
          supplierId,
          sku: `017-${randomUUID()}`,
          title: "Chinelo Slin - Azul 37",
          costCents: 1000,
          suggestedPriceCents: 2500,
          stock: 2,
          reservedStock: 2,
        },
        {
          supplierId,
          sku: `017-${randomUUID()}`,
          title: "Chinelo Slin - Azul 38",
          costCents: 1000,
          suggestedPriceCents: 2500,
          reviewStatus: "draft",
        },
      ])
      .returning();

    const loose = await listLooseSupplierProducts(database, supplierId);

    expect(new Set(loose.map(({ id }) => id))).toEqual(new Set([azul36.productId, azul37?.id]));
    expect(loose.find(({ id }) => id === azul37?.id)?.stock).toBe(0);
    expect(loose.some(({ id }) => id === draft?.id)).toBe(false);
  } finally {
    await azul36.cleanup();
  }
});
