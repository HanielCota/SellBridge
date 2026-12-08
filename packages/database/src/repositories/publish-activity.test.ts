import { AI_COVER_WAITING_REASON } from "@sellbridge/shared/listing-ai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testStoreInput,
} from "../testing/fixtures.ts";
import { createListingWithTargets, markTargetFailed, markTargetPublished } from "./listings.ts";
import { getPublishActivity } from "./publish-activity.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let catalog: Awaited<ReturnType<typeof createTestSupplierProduct>>;

async function createTarget(tenantId: string, storeId: string): Promise<string> {
  const created = await createListingWithTargets(
    database,
    tenantId,
    {
      supplierProductId: catalog.productId,
      title: "Anúncio",
      description: "Descrição",
      priceCents: 3000,
    },
    [storeId],
  );
  const [targetId] = created.targetIds;
  if (targetId === undefined) throw new Error("alvo não criado");
  return targetId;
}

async function createStore(tenantId: string, suffix: string) {
  return upsertStoreConnection(
    database,
    testStoreInput(tenantId, `activity-${suffix}-${tenantId}`),
  );
}

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  catalog = await createTestSupplierProduct(database, {
    sku: "ACTIVITY-1",
    title: "Produto andamento",
    costCents: 1000,
    suggestedPriceCents: 3000,
  });
  const stores = await Promise.all(
    ["a", "b", "c", "d", "e"].map((suffix) => createStore(tenants.tenantA, suffix)),
  );
  const ids: string[] = [];
  for (const store of stores) {
    ids.push(await createTarget(tenants.tenantA, store.id));
  }
  const [published, failed, retrying, waiting] = ids;
  if (
    published === undefined ||
    failed === undefined ||
    retrying === undefined ||
    waiting === undefined
  ) {
    throw new Error("alvos não criados");
  }
  await markTargetPublished(database, published, { externalId: "MOCK-ACT-1", externalUrl: null });
  await markTargetFailed(database, failed, "Categoria recusada", { final: true });
  await markTargetFailed(database, retrying, "Tempo esgotado", { final: false });
  await markTargetFailed(database, waiting, AI_COVER_WAITING_REASON, { final: false });
});

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  await database.$client.end();
});

describe("getPublishActivity", () => {
  it("counts the round's publications going, waiting for the cover, live and failed", async () => {
    const activity = await getPublishActivity(database, tenants.tenantA, null, new Date());

    expect(activity).toMatchObject({ going: 2, waitingForCover: 1, published: 1, failed: 1 });
    expect(activity.roundStartedAt).toBeInstanceOf(Date);
  });

  it("finds no round for a reseller with nothing going out and no known start", async () => {
    const activity = await getPublishActivity(database, tenants.tenantB, null, new Date());

    expect(activity).toEqual({
      going: 0,
      waitingForCover: 0,
      published: 0,
      failed: 0,
      roundStartedAt: null,
    });
  });

  it("never counts another reseller's publications", async () => {
    const longAgo = new Date(Date.now() - 60 * 60 * 1000);

    const activity = await getPublishActivity(database, tenants.tenantB, longAgo, new Date());

    expect(activity).toMatchObject({ going: 0, waitingForCover: 0, published: 0, failed: 0 });
  });

  it("leaves out finished publications older than a day, even with one still stuck", async () => {
    const twoDaysLater = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);

    const activity = await getPublishActivity(database, tenants.tenantA, null, twoDaysLater);

    expect(activity).toMatchObject({ going: 2, waitingForCover: 1, published: 0, failed: 0 });
  });
});
