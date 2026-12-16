import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  orderItems,
  productModelColors,
  productModelSizes,
  productModels,
  supplierProducts,
} from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testStoreInput,
} from "../testing/fixtures.ts";
import { linkOrderItemToProduct } from "./listing-links.ts";
import { upsertMarketplaceOrder } from "./orders.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
const SIZE_COSTS = [
  { size: "P", costCents: 2_100 },
  { size: "M", costCents: 2_200 },
  { size: "G", costCents: 2_300 },
] as const;
const SMALL_COST_CENTS = 2_100;
const MEDIUM_COST_CENTS = 2_200;
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let shopeeStore = "";
const sizeProducts = new Map<string, string>();

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  supplier = await createTestSupplierProduct(database, {
    sku: `KIT-${randomUUID().slice(0, 6)}`,
    title: "Produto avulso",
    costCents: 1_000,
    suggestedPriceCents: 2_000,
    stock: 5,
  });
  const [model] = await database
    .insert(productModels)
    .values({ supplierId: supplier.supplierId, code: "KIT-CAMISETA", title: "Kit Camiseta" })
    .returning({ id: productModels.id });
  if (model === undefined) {
    throw new Error("model not created");
  }
  await database
    .insert(productModelColors)
    .values({ modelId: model.id, name: "Preto", position: 0 });
  const sizes = SIZE_COSTS.map((entry) => entry.size);
  await database
    .insert(productModelSizes)
    .values(sizes.map((name, position) => ({ modelId: model.id, name, position })));
  const rows = await database
    .insert(supplierProducts)
    .values(
      SIZE_COSTS.map(({ size, costCents }) => ({
        supplierId: supplier.supplierId,
        modelId: model.id,
        color: "Preto",
        size,
        sku: `KIT-PRETO-${size}-${randomUUID().slice(0, 6)}`,
        title: `Kit Camiseta Preto ${size}`,
        costCents,
        suggestedPriceCents: 5_990,
        stock: 10,
      })),
    )
    .returning({ id: supplierProducts.id, size: supplierProducts.size });
  for (const row of rows) {
    sizeProducts.set(row.size ?? "", row.id);
  }
  const shopee = await upsertStoreConnection(database, {
    ...testStoreInput(tenants.tenantA, `shopee-${tenants.tenantA}`),
    marketplace: "shopee",
  });
  shopeeStore = shopee.id;
});

afterAll(async () => {
  await tenants.cleanup();
  await supplier.cleanup();
  await database.$client.end();
});

function paidSale(externalListingId: string, variation: string) {
  return {
    externalOrderId: `261215${randomUUID().slice(0, 8)}`,
    status: "paid" as const,
    totalCents: 5_990,
    marketplaceFeeCents: 0,
    buyerName: null,
    orderedAt: new Date(),
    items: [
      {
        externalListingId,
        title: `Kit Camiseta Básica - ${variation}`,
        quantity: 1,
        unitPriceCents: 5_990,
      },
    ],
  };
}

async function itemOf(orderId: string) {
  const [item] = await database
    .select({
      id: orderItems.id,
      supplierProductId: orderItems.supplierProductId,
      unitCostCents: orderItems.unitCostCents,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId));
  if (item === undefined) {
    throw new Error(`order ${orderId} has no item`);
  }
  return item;
}

async function linkFirstSize(adId: string, storeId = shopeeStore) {
  const first = await upsertMarketplaceOrder(
    database,
    tenants.tenantA,
    storeId,
    paidSale(`${adId}:1`, "Preto,P"),
  );
  await linkOrderItemToProduct(database, {
    tenantId: tenants.tenantA,
    orderItemId: (await itemOf(first.orderId)).id,
    supplierProductId: sizeProducts.get("P") ?? "",
    costCents: SMALL_COST_CENTS,
  });
}

describe("sizes of an ad already tied to a catalog model", () => {
  it("arrive tied to the combination of the same colour and size", async () => {
    const adId = String(Date.now());
    await linkFirstSize(adId);

    const next = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(`${adId}:2`, "Preto,M"),
    );

    expect(await itemOf(next.orderId)).toMatchObject({
      supplierProductId: sizeProducts.get("M"),
      unitCostCents: MEDIUM_COST_CENTS,
    });
  });

  it("wait for the reseller when no combination fits the sold variation", async () => {
    const adId = String(Date.now() + 1);
    await linkFirstSize(adId);

    const next = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(`${adId}:3`, "Branco,M"),
    );

    expect(await itemOf(next.orderId)).toMatchObject({ supplierProductId: null });
  });

  it("does not infer a size for an ad outside Shopee", async () => {
    const store = await upsertStoreConnection(database, {
      ...testStoreInput(tenants.tenantA, randomUUID()),
      marketplace: "mercado_livre",
    });
    const adId = randomUUID();
    await linkFirstSize(adId, store.id);
    const sale = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      store.id,
      paidSale(`${adId}:2`, "Preto,M"),
    );

    expect(await itemOf(sale.orderId)).toMatchObject({ supplierProductId: null });
  });

  it("does not infer a size when the ad has both a model and a standalone product linked", async () => {
    const adId = randomUUID();
    await linkFirstSize(adId);
    const standalone = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(`${adId}:4`, "Avulso"),
    );
    await linkOrderItemToProduct(database, {
      tenantId: tenants.tenantA,
      orderItemId: (await itemOf(standalone.orderId)).id,
      supplierProductId: supplier.productId,
      costCents: 1_000,
    });
    const sale = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(`${adId}:2`, "Preto,M"),
    );

    expect(await itemOf(sale.orderId)).toMatchObject({ supplierProductId: null });
  });

  it("stay waiting when no size of the ad was ever tied", async () => {
    const adId = String(Date.now() + 2);

    const sale = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(`${adId}:2`, "Preto,M"),
    );

    expect(await itemOf(sale.orderId)).toMatchObject({ supplierProductId: null });
  });
});
