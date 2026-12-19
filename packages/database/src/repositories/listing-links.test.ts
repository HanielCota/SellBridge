import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { orderItems, orderShipments, supplierProducts } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testAddress,
  testStoreInput,
} from "../testing/fixtures.ts";
import { linkOrderItemToProduct } from "./listing-links.ts";
import { upsertMarketplaceOrder } from "./orders.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
const PRODUCT_COST_CENTS = 2_100;
const PRODUCT_STOCK = 10;
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let catalog: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let shopeeStore = "";
let mercadoLivreStore = "";
let tiktokStore = "";

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  catalog = await createTestSupplierProduct(database, {
    sku: `SLIDE-${randomUUID().slice(0, 6)}`,
    title: "Kit Chinelo Slide",
    costCents: PRODUCT_COST_CENTS,
    suggestedPriceCents: 5_990,
    stock: PRODUCT_STOCK,
  });
  const shopee = await upsertStoreConnection(database, {
    ...testStoreInput(tenants.tenantA, `shopee-${tenants.tenantA}`),
    marketplace: "shopee",
  });
  const mercadoLivre = await upsertStoreConnection(database, {
    ...testStoreInput(tenants.tenantA, `ml-${tenants.tenantA}`),
    marketplace: "mercado_livre",
  });
  const tiktok = await upsertStoreConnection(database, {
    ...testStoreInput(tenants.tenantA, `tiktok-${tenants.tenantA}`),
    marketplace: "tiktok_shop",
  });
  shopeeStore = shopee.id;
  mercadoLivreStore = mercadoLivre.id;
  tiktokStore = tiktok.id;
});

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  await database.$client.end();
});

function paidSale(externalListingId: string) {
  return {
    externalOrderId: `261129${randomUUID().slice(0, 8)}`,
    status: "paid" as const,
    totalCents: 5_990,
    marketplaceFeeCents: 0,
    buyerName: null,
    orderedAt: new Date(),
    items: [
      { externalListingId, title: "Kit Chinelo Slide - Preto", quantity: 1, unitPriceCents: 5_990 },
    ],
  };
}

async function itemsOf(orderId: string) {
  return database
    .select({
      id: orderItems.id,
      supplierProductId: orderItems.supplierProductId,
      unitCostCents: orderItems.unitCostCents,
      stockState: orderItems.stockState,
      externalListingId: orderItems.externalListingId,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId));
}

async function firstItemOf(orderId: string) {
  const [item] = await itemsOf(orderId);
  if (item === undefined) {
    throw new Error(`order ${orderId} has no item`);
  }
  return item;
}

async function reservedStock(): Promise<number> {
  const [product] = await database
    .select({ reservedStock: supplierProducts.reservedStock })
    .from(supplierProducts)
    .where(eq(supplierProducts.id, catalog.productId));
  return product?.reservedStock ?? -1;
}

function linkInput(orderItemId: string) {
  return {
    tenantId: tenants.tenantA,
    orderItemId,
    supplierProductId: catalog.productId,
    costCents: PRODUCT_COST_CENTS,
  };
}

describe("linking an outside marketplace ad to a catalog product", () => {
  it("lets an order from an ad made outside SellBridge reach the supplier", async () => {
    const adId = `${Date.now()}:1`;
    const order = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(adId),
    );
    const before = await firstItemOf(order.orderId);
    const reservedBefore = await reservedStock();

    const result = await linkOrderItemToProduct(database, linkInput(before.id));

    expect(before).toMatchObject({
      supplierProductId: null,
      unitCostCents: 0,
      externalListingId: adId,
    });
    expect(result).toMatchObject({ orderId: order.orderId, linkedItems: 1, remembered: true });
    expect(await firstItemOf(order.orderId)).toMatchObject({
      supplierProductId: catalog.productId,
      unitCostCents: PRODUCT_COST_CENTS,
      stockState: "reserved",
    });
    expect(await reservedStock()).toBe(reservedBefore + 1);
  });

  it("ties the other waiting sales of the same ad and the next ones that arrive", async () => {
    const adId = `${Date.now()}:2`;
    const first = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(adId),
    );
    const second = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(adId),
    );

    const result = await linkOrderItemToProduct(
      database,
      linkInput((await firstItemOf(first.orderId)).id),
    );
    const next = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(adId),
    );

    expect(result.linkedItems).toBe(2);
    expect((await firstItemOf(second.orderId)).supplierProductId).toBe(catalog.productId);
    expect(await firstItemOf(next.orderId)).toMatchObject({
      supplierProductId: catalog.productId,
      unitCostCents: PRODUCT_COST_CENTS,
      stockState: "reserved",
    });
  });

  it("returns every paid order it tied, so each can be forwarded on its own", async () => {
    const adId = `${Date.now()}:3`;
    const first = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(adId),
    );
    const second = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(adId),
    );

    const result = await linkOrderItemToProduct(
      database,
      linkInput((await firstItemOf(first.orderId)).id),
    );

    expect(result.paidOrderIds.toSorted()).toEqual([first.orderId, second.orderId].toSorted());
  });

  it("links only the item when it came before the ad id was kept", async () => {
    const order = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(`${Date.now()}:3`),
    );
    const item = await firstItemOf(order.orderId);
    await database
      .update(orderItems)
      .set({ externalListingId: null })
      .where(eq(orderItems.id, item.id));

    const result = await linkOrderItemToProduct(database, linkInput(item.id));

    expect(result).toMatchObject({ linkedItems: 1, remembered: false });
    expect((await firstItemOf(order.orderId)).supplierProductId).toBe(catalog.productId);
  });

  it("refuses an item that is already tied to a product", async () => {
    const order = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(`${Date.now()}:4`),
    );
    const item = await firstItemOf(order.orderId);
    await linkOrderItemToProduct(database, linkInput(item.id));

    await expect(linkOrderItemToProduct(database, linkInput(item.id))).rejects.toThrow(
      "já está ligado",
    );
  });

  it("refuses an order that was already forwarded", async () => {
    const order = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(`${Date.now()}:5`),
    );
    await database.insert(orderShipments).values({
      tenantId: tenants.tenantA,
      orderId: order.orderId,
      supplierId: catalog.supplierId,
      address: testAddress,
      items: [],
    });

    await expect(
      linkOrderItemToProduct(database, linkInput((await firstItemOf(order.orderId)).id)),
    ).rejects.toThrow("já foi enviado");
  });

  it("refuses another reseller's item", async () => {
    const order = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      shopeeStore,
      paidSale(`${Date.now()}:6`),
    );
    const item = await firstItemOf(order.orderId);

    await expect(
      linkOrderItemToProduct(database, { ...linkInput(item.id), tenantId: tenants.tenantB }),
    ).rejects.toThrow("não encontrado");
  });

  it("remembers a Mercado Livre ad per size: the same size arrives tied, another size waits", async () => {
    const adId = `MLB${Date.now()}`;
    const first = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      mercadoLivreStore,
      paidSale(`${adId}:1`),
    );

    const result = await linkOrderItemToProduct(
      database,
      linkInput((await firstItemOf(first.orderId)).id),
    );
    const sameSize = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      mercadoLivreStore,
      paidSale(`${adId}:1`),
    );
    const otherSize = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      mercadoLivreStore,
      paidSale(`${adId}:2`),
    );

    expect(result).toMatchObject({ linkedItems: 1, remembered: true });
    expect(await firstItemOf(sameSize.orderId)).toMatchObject({
      supplierProductId: catalog.productId,
      unitCostCents: PRODUCT_COST_CENTS,
      stockState: "reserved",
    });
    expect((await firstItemOf(otherSize.orderId)).supplierProductId).toBeNull();
  });

  it("keeps TikTok Shop items out of linking", async () => {
    const order = await upsertMarketplaceOrder(
      database,
      tenants.tenantA,
      tiktokStore,
      paidSale(`TT${Date.now()}`),
    );

    await expect(
      linkOrderItemToProduct(database, linkInput((await firstItemOf(order.orderId)).id)),
    ).rejects.toThrow("Mercado Livre");
  });
});
