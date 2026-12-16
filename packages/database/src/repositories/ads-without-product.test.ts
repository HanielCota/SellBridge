import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { orderItems } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testStoreInput,
} from "../testing/fixtures.ts";
import { adNameOfTitle, listAdsWithoutProduct } from "./ads-without-product.ts";
import { linkOrderItemToProduct } from "./listing-links.ts";
import { upsertMarketplaceOrder } from "./orders.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
const PRODUCT_COST_CENTS = 2_100;
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let catalog: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let shopeeStore = "";
let tiktokStore = "";

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  catalog = await createTestSupplierProduct(database, {
    sku: `ADS-${randomUUID().slice(0, 6)}`,
    title: "Kit Camiseta",
    costCents: PRODUCT_COST_CENTS,
    suggestedPriceCents: 5_990,
    stock: 10,
  });
  const shopee = await upsertStoreConnection(database, {
    ...testStoreInput(tenants.tenantA, `shopee-ads-${tenants.tenantA}`),
    marketplace: "shopee",
  });
  const tiktok = await upsertStoreConnection(database, {
    ...testStoreInput(tenants.tenantA, `tiktok-ads-${tenants.tenantA}`),
    marketplace: "tiktok_shop",
  });
  shopeeStore = shopee.id;
  tiktokStore = tiktok.id;
});

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  await database.$client.end();
});

function sale(storeId: string, externalListingId: string, title: string, orderedAt: Date) {
  return upsertMarketplaceOrder(database, tenants.tenantA, storeId, {
    externalOrderId: `261216${randomUUID().slice(0, 8)}`,
    status: "paid",
    totalCents: 5_990,
    marketplaceFeeCents: 0,
    buyerName: null,
    orderedAt,
    items: [{ externalListingId, title, quantity: 1, unitPriceCents: 5_990 }],
  });
}

describe("adNameOfTitle", () => {
  it("drops the colour and size the marketplace adds to the ad name", () => {
    expect(adNameOfTitle("Kit Camiseta - Básica - Preto,M")).toBe("Kit Camiseta - Básica");
    expect(adNameOfTitle("Kit Camiseta")).toBe("Kit Camiseta");
  });
});

describe("listAdsWithoutProduct", () => {
  it("lists each outside ad once, with its waiting sales and the newest one to open", async () => {
    const adId = `33${Date.now()}`;
    await sale(
      shopeeStore,
      `${adId}:1`,
      "Kit Camiseta - Preto,P",
      new Date("2026-12-14T12:00:00Z"),
    );
    const newest = await sale(
      shopeeStore,
      `${adId}:2`,
      "Kit Camiseta - Branco,G",
      new Date("2026-12-15T12:00:00Z"),
    );
    await sale(tiktokStore, `${adId}9`, "Bolsa de TikTok", new Date("2026-12-15T12:00:00Z"));

    const ads = await listAdsWithoutProduct(database, tenants.tenantA);

    const camiseta = ads.find((ad) => ad.adName === "Kit Camiseta");
    expect(camiseta).toMatchObject({
      marketplace: "shopee",
      waitingSales: 2,
      newestOrderId: newest.orderId,
    });
    expect(ads.some((ad) => ad.adName === "Bolsa de TikTok")).toBe(false);
    expect(await listAdsWithoutProduct(database, tenants.tenantB)).toEqual([]);
  });

  it("gives two ads from the same newest order different identities", async () => {
    const externalIds = [randomUUID(), randomUUID()];
    const order = await upsertMarketplaceOrder(database, tenants.tenantA, shopeeStore, {
      externalOrderId: randomUUID(),
      status: "paid",
      totalCents: 4_000,
      marketplaceFeeCents: 0,
      buyerName: null,
      orderedAt: new Date(),
      items: externalIds.map((externalListingId) => ({
        externalListingId,
        title: "Anúncio com o mesmo nome",
        quantity: 1,
        unitPriceCents: 2_000,
      })),
    });

    const ads = await listAdsWithoutProduct(database, tenants.tenantA);
    const rows = ads.filter((ad) => ad.newestOrderId === order.orderId);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((ad) => ad.id))).toEqual(
      new Set(externalIds.map((id) => `${shopeeStore}:${id}`)),
    );
  });

  it("drops an ad once its sales are tied to a product", async () => {
    const adId = `44${Date.now()}`;
    const order = await sale(shopeeStore, adId, "Kit Ligado", new Date("2026-12-15T12:00:00Z"));
    const [item] = await database
      .select({ id: orderItems.id })
      .from(orderItems)
      .where(eq(orderItems.orderId, order.orderId));
    if (item === undefined) {
      throw new Error("the sale was saved without its item");
    }

    await linkOrderItemToProduct(database, {
      tenantId: tenants.tenantA,
      orderItemId: item.id,
      supplierProductId: catalog.productId,
      costCents: PRODUCT_COST_CENTS,
    });

    const ads = await listAdsWithoutProduct(database, tenants.tenantA);
    expect(ads.some((ad) => ad.adName === "Kit Ligado")).toBe(false);
  });
});
