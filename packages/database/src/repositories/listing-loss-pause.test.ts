import { randomUUID } from "node:crypto";
import { DEFAULT_FEE_SCHEDULE } from "@sellbridge/shared/fee-model";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listingTargets, supplierProducts } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testStoreInput,
} from "../testing/fixtures.ts";
import { updateListingPrice } from "./listing-actions.ts";
import {
  findLiveListingsOfProducts,
  findLiveListingsPage,
  findLiveListingsSoldIn,
  findSupplierProductCosts,
  pauseListingsLosingMoney,
  productsWithRaisedCost,
} from "./listing-loss-pause.ts";
import { createListingWithTargets, markTargetPublished } from "./listings.ts";
import { listNotificationEvents } from "./notifications.ts";
import { upsertMarketplaceOrder } from "./orders.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let catalog: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let listingId = "";
let targetId = "";
let storeId = "";

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  catalog = await createTestSupplierProduct(database, {
    sku: `LOSS-${randomUUID()}`,
    title: "Bolsa tiracolo",
    costCents: 9_500,
    suggestedPriceCents: 14_290,
  });
  const store = await upsertStoreConnection(
    database,
    testStoreInput(tenants.tenantA, `loss-${tenants.tenantA}`),
  );
  const listing = await createListingWithTargets(
    database,
    tenants.tenantA,
    {
      supplierProductId: catalog.productId,
      title: "Bolsa tiracolo",
      description: "Bolsa",
      priceCents: 21_990,
    },
    [store.id],
  );
  storeId = store.id;
  listingId = listing.listingId;
  targetId = listing.targetIds[0] ?? "";
});

beforeEach(async () => {
  await database
    .update(supplierProducts)
    .set({ costCents: 9_500 })
    .where(eq(supplierProducts.id, catalog.productId));
  await database
    .update(listingTargets)
    .set({ status: "pending", pauseReason: null })
    .where(eq(listingTargets.id, targetId));
  await markTargetPublished(database, targetId, {
    externalId: `LOSS-${randomUUID()}`,
    externalUrl: "https://example.com/loss",
  });
});

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  await database.$client.end();
});

async function publishAs(externalId: string): Promise<string> {
  await database.update(listingTargets).set({ externalId }).where(eq(listingTargets.id, targetId));
  return externalId;
}

async function targetState() {
  const [row] = await database
    .select({ status: listingTargets.status, pauseReason: listingTargets.pauseReason })
    .from(listingTargets)
    .where(and(eq(listingTargets.id, targetId), eq(listingTargets.tenantId, tenants.tenantA)));
  return row;
}

describe("listing paused at a loss", () => {
  it("finds the live listings of a product with their reseller and stores", async () => {
    const live = await findLiveListingsOfProducts(database, [catalog.productId]);

    expect(live).toEqual([
      expect.objectContaining({
        tenantId: tenants.tenantA,
        listingId,
        priceCents: 21_990,
        costCents: 9_500,
        marketplaces: ["mock"],
      }),
    ]);
  });

  it("tells which item the listing is on each store", async () => {
    const externalId = await publishAs(`ITEM-${randomUUID()}`);

    const [live] = await findLiveListingsOfProducts(database, [catalog.productId]);

    expect(live?.itemIds).toEqual({ [storeId]: externalId });
  });

  it("walks every live listing page by page, in id order", async () => {
    const seen: string[] = [];
    let page = await findLiveListingsPage(database, { afterId: null, limit: 1 });
    while (page.length > 0) {
      seen.push(...page.map((listing) => listing.listingId));
      page = await findLiveListingsPage(database, { afterId: seen.at(-1) ?? null, limit: 1 });
    }

    expect(seen.filter((id) => id === listingId)).toEqual([listingId]);
    expect(seen).toEqual(seen.toSorted());
  });

  it("finds the live listing a sale came from, on the sale's marketplace only", async () => {
    const externalListingId = await publishAs(`SOLD-${randomUUID()}`);
    const { orderId } = await upsertMarketplaceOrder(database, tenants.tenantA, storeId, {
      externalOrderId: `SOLD-${randomUUID()}`,
      status: "paid",
      totalCents: 21_990,
      buyerName: "Ana",
      orderedAt: new Date(),
      items: [{ externalListingId, title: "Bolsa tiracolo", quantity: 1, unitPriceCents: 21_990 }],
    });

    const sold = await findLiveListingsSoldIn(database, { orderId, marketplace: "mock" });

    expect(sold.map((listing) => listing.listingId)).toEqual([listingId]);
    expect(await findLiveListingsSoldIn(database, { orderId, marketplace: "shopee" })).toEqual([]);
  });

  it("pauses the live store with the loss reason and shows it in the bell", async () => {
    const paused = await pauseListingsLosingMoney(
      database,
      tenants.tenantA,
      [{ listingId, title: "Bolsa tiracolo", problem: "O preço mínimo é R$ 245,90" }],
      "supplier_cost",
    );
    const bell = await listNotificationEvents(database, {
      tenantId: tenants.tenantA,
      userId: randomUUID(),
      reviewableSince: new Date(),
    });

    expect(paused).toBe(1);
    expect(await targetState()).toEqual({ status: "paused", pauseReason: "price_below_floor" });
    expect(bell.events).toContainEqual(
      expect.objectContaining({ kind: "listing_loss", entityId: listingId }),
    );
    expect(await findLiveListingsOfProducts(database, [catalog.productId])).toEqual([]);
  });

  it("puts the store back on sale when a new price pays", async () => {
    await pauseListingsLosingMoney(
      database,
      tenants.tenantA,
      [{ listingId, title: "Bolsa tiracolo", problem: "O preço mínimo é R$ 245,90" }],
      "supplier_cost",
    );

    const outcome = await updateListingPrice(database, tenants.tenantA, {
      listingId,
      priceCents: 29_990,
      feeSchedule: DEFAULT_FEE_SCHEDULE,
    });

    expect(outcome).toEqual({ resumedStores: 1 });
    expect(await targetState()).toEqual({ status: "published", pauseReason: null });
  });

  it("leaves another reseller's pause alone", async () => {
    const paused = await pauseListingsLosingMoney(
      database,
      tenants.tenantB,
      [{ listingId, title: "Bolsa tiracolo", problem: "O preço mínimo é R$ 245,90" }],
      "supplier_cost",
    );

    expect(paused).toBe(0);
    expect(await targetState()).toEqual({ status: "published", pauseReason: null });
  });
});

describe("raised costs", () => {
  it("reads the supplier's costs before a save and names the ones it raised", async () => {
    const before = await findSupplierProductCosts(database, {
      supplierId: catalog.supplierId,
      productIds: [catalog.productId],
    });

    const raised = productsWithRaisedCost(before, [
      { id: catalog.productId, costCents: 20_000 },
      { id: randomUUID(), costCents: 30_000 },
    ]);

    expect(before.get(catalog.productId)).toBe(9_500);
    expect(raised).toEqual([catalog.productId]);
    expect(productsWithRaisedCost(before, [{ id: catalog.productId, costCents: 9_000 }])).toEqual(
      [],
    );
  });

  it("never reads another supplier's product cost", async () => {
    const costs = await findSupplierProductCosts(database, {
      supplierId: randomUUID(),
      productIds: [catalog.productId],
    });

    expect(costs.size).toBe(0);
  });
});
