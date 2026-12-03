import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testStoreInput,
} from "../testing/fixtures.ts";
import { listRecentManualSaleProductIds } from "./manual-sale-history.ts";
import { recordManualOrder, upsertMarketplaceOrder } from "./orders.ts";
import { ensureManualStore, upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let slide: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let sandal: Awaited<ReturnType<typeof createTestSupplierProduct>>;

function catalogProduct(title: string) {
  return createTestSupplierProduct(database, {
    sku: `MANUAL-${randomUUID().slice(0, 6)}`,
    title,
    costCents: 2_000,
    suggestedPriceCents: 5_000,
    stock: 10,
  });
}

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  slide = await catalogProduct("Chinelo Slide 38");
  sandal = await catalogProduct("Sandália 36");
});

afterAll(async () => {
  await tenants.cleanup();
  await slide.cleanup();
  await sandal.cleanup();
  await database.$client.end();
});

async function sellByHand(tenantId: string, productId: string, orderedAt: Date) {
  const storeId = await ensureManualStore(database, tenantId, "shopee");
  await recordManualOrder(database, tenantId, storeId, {
    externalOrderId: `manual-${randomUUID()}`,
    buyerName: "Maria Compradora",
    orderedAt,
    marketplaceFeeCents: 0,
    items: [
      {
        supplierProductId: productId,
        title: "Venda",
        quantity: 1,
        unitPriceCents: 5_000,
        costCents: 2_000,
      },
    ],
  });
}

describe("products already sold in manual sales", () => {
  it("lists each product once, the one sold last first", async () => {
    await sellByHand(tenants.tenantA, slide.productId, new Date("2026-12-01T10:00:00Z"));
    await sellByHand(tenants.tenantA, sandal.productId, new Date("2026-12-02T10:00:00Z"));
    await sellByHand(tenants.tenantA, slide.productId, new Date("2026-12-03T10:00:00Z"));

    const recent = await listRecentManualSaleProductIds(database, tenants.tenantA, 5);

    expect(recent).toEqual([slide.productId, sandal.productId]);
  });

  it("leaves out marketplace sales and other resellers' sales", async () => {
    const store = await upsertStoreConnection(database, {
      ...testStoreInput(tenants.tenantB, `shopee-${tenants.tenantB}`),
      marketplace: "shopee",
    });
    await upsertMarketplaceOrder(database, tenants.tenantB, store.id, {
      externalOrderId: `261203${randomUUID().slice(0, 8)}`,
      status: "paid",
      totalCents: 5_000,
      marketplaceFeeCents: 0,
      buyerName: null,
      orderedAt: new Date(),
      items: [{ externalListingId: "999:1", title: "Anúncio", quantity: 1, unitPriceCents: 5_000 }],
    });

    expect(await listRecentManualSaleProductIds(database, tenants.tenantB, 5)).toEqual([]);
  });

  it("refuses a limit outside 1 to 20", async () => {
    await expect(listRecentManualSaleProductIds(database, tenants.tenantA, 0)).rejects.toThrow(
      "got 0",
    );
    await expect(listRecentManualSaleProductIds(database, tenants.tenantA, 21)).rejects.toThrow(
      "got 21",
    );
  });
});
