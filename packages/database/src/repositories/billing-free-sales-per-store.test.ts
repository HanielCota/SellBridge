import { randomUUID } from "node:crypto";
import {
  billingNotice,
  FREE_SALE_LIMIT,
  STORE_FREE_SALES_USED_MESSAGE,
} from "@sellbridge/shared/billing";
import { afterAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { freeSaleShopUses, orders, storeConnections } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestTenants,
  createTestUsers,
  testStoreInput,
} from "../testing/fixtures.ts";
import { deleteTenantData } from "./account-deletion.ts";
import {
  assertBillingSaleAccess,
  findBillingAccess,
  findBillingAccessInput,
  nextFreeSaleSlot,
  saveBillingCourtesy,
} from "./billing.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
const RULES = { transition: null, pastDueGraceDays: 5 };
const cleanups: Array<() => Promise<void>> = [];

afterAll(async () => {
  for (const cleanup of cleanups) {
    await cleanup();
  }
  await database.$client.end();
});

async function newTenant() {
  const created = await createTestTenants(database, 1);
  cleanups.push(created.cleanup);
  const [tenantId] = created.ids;
  if (tenantId === undefined) throw new Error("missing fixture tenant");
  return tenantId;
}

/** Sales already delivered, each holding a free slot, so they never block a deletion. */
async function recordFreeSales(tenantId: string, storeId: string, amount: number) {
  await database.insert(orders).values(
    Array.from({ length: amount }, (_, index) => ({
      tenantId,
      storeConnectionId: storeId,
      externalOrderId: `FREE-${randomUUID()}`,
      status: "delivered" as const,
      totalCents: 2500,
      marketplaceFeeCents: 0,
      orderedAt: new Date(),
      paidAt: new Date(),
      freeSaleSlot: index + 1,
    })),
  );
}

async function disconnect(storeId: string) {
  await database
    .update(storeConnections)
    .set({ status: "disconnected" })
    .where(eq(storeConnections.id, storeId));
}

async function keptUses(shopId: string) {
  const [kept] = await database
    .select({ salesUsed: freeSaleShopUses.salesUsed })
    .from(freeSaleShopUses)
    .where(
      and(eq(freeSaleShopUses.marketplace, "mock"), eq(freeSaleShopUses.externalShopId, shopId)),
    );
  return kept?.salesUsed ?? null;
}

describe("free sales counted once per store", () => {
  it("gives a new account only the free sales the store has left after the old account is deleted", async () => {
    const shopId = `per-store-${randomUUID()}`;
    const oldTenant = await newTenant();
    const oldStore = await upsertStoreConnection(database, testStoreInput(oldTenant, shopId));
    await recordFreeSales(oldTenant, oldStore.id, 8);
    await disconnect(oldStore.id);
    await deleteTenantData(database, oldTenant);

    const newTenantId = await newTenant();
    await upsertStoreConnection(database, testStoreInput(newTenantId, shopId));

    expect(await keptUses(shopId)).toBe(8);
    expect(await findBillingAccess(database, newTenantId, RULES)).toEqual({
      kind: "free",
      salesUsed: 8,
    });
  });

  it("gives no free sales to a new account whose store used them all in a deleted account", async () => {
    const shopId = `used-up-${randomUUID()}`;
    const oldTenant = await newTenant();
    const oldStore = await upsertStoreConnection(database, testStoreInput(oldTenant, shopId));
    await recordFreeSales(oldTenant, oldStore.id, FREE_SALE_LIMIT);
    await disconnect(oldStore.id);
    await deleteTenantData(database, oldTenant);

    const newTenantId = await newTenant();
    await upsertStoreConnection(database, testStoreInput(newTenantId, shopId));
    const input = await findBillingAccessInput(database, newTenantId, RULES);

    expect(await findBillingAccess(database, newTenantId, RULES)).toEqual({ kind: "none" });
    expect(billingNotice(input)).toEqual({ kind: "store_free_sales_used" });
    expect(await database.transaction(async (tx) => nextFreeSaleSlot(tx, newTenantId))).toBeNull();
    await expect(assertBillingSaleAccess(database, newTenantId, RULES)).rejects.toMatchObject({
      message: STORE_FREE_SALES_USED_MESSAGE,
    });
  });

  it("counts what the store used in another account that still exists", async () => {
    const shopId = `moved-${randomUUID()}`;
    const firstTenant = await newTenant();
    const firstStore = await upsertStoreConnection(database, testStoreInput(firstTenant, shopId));
    await recordFreeSales(firstTenant, firstStore.id, 5);
    await disconnect(firstStore.id);

    const secondTenant = await newTenant();
    await upsertStoreConnection(database, testStoreInput(secondTenant, shopId));

    expect(await findBillingAccess(database, secondTenant, RULES)).toEqual({
      kind: "free",
      salesUsed: 5,
    });
    expect(await database.transaction(async (tx) => nextFreeSaleSlot(tx, secondTenant))).toBe(1);
  });

  it("keeps adding up when the same store goes through more than one deleted account", async () => {
    const shopId = `twice-${randomUUID()}`;
    for (const amount of [6, 7]) {
      const tenantId = await newTenant();
      const store = await upsertStoreConnection(database, testStoreInput(tenantId, shopId));
      await recordFreeSales(tenantId, store.id, amount);
      await disconnect(store.id);
      await deleteTenantData(database, tenantId);
    }

    expect(await keptUses(shopId)).toBe(13);
  });

  it("still gives all the free sales to an account with a store never used before", async () => {
    const tenantId = await newTenant();
    await upsertStoreConnection(database, testStoreInput(tenantId, `fresh-${randomUUID()}`));

    expect(await findBillingAccess(database, tenantId, RULES)).toEqual({
      kind: "free",
      salesUsed: 0,
    });
  });

  it("keeps a courtesy plan in force for an account whose store used the free sales", async () => {
    const shopId = `courtesy-${randomUUID()}`;
    const oldTenant = await newTenant();
    const oldStore = await upsertStoreConnection(database, testStoreInput(oldTenant, shopId));
    await recordFreeSales(oldTenant, oldStore.id, FREE_SALE_LIMIT);
    await disconnect(oldStore.id);
    await deleteTenantData(database, oldTenant);
    const tenantId = await newTenant();
    await upsertStoreConnection(database, testStoreInput(tenantId, shopId));

    const team = await createTestUsers(database, 1);
    cleanups.push(team.cleanup);
    const [grantedBy] = team.ids;
    if (grantedBy === undefined) throw new Error("missing fixture user");
    await saveBillingCourtesy(database, {
      tenantId,
      plan: "start",
      expiresAt: null,
      reason: "Parceiro",
      grantedBy,
    });

    expect(await findBillingAccess(database, tenantId, RULES)).toMatchObject({
      kind: "plan",
      source: "courtesy",
    });
  });
});
