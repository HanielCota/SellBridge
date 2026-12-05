import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listingTargets } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testStoreInput,
} from "../testing/fixtures.ts";
import { resetListingErrorsForRetry } from "./listing-actions.ts";
import {
  claimTargetForPublishing,
  createListingWithTargets,
  markTargetFailed,
} from "./listings.ts";
import { upsertStoreConnection } from "./stores.ts";
import {
  claimSupplierRefusalNotice,
  findSupplierRefusal,
  releaseSupplierRefusalNotice,
} from "./supplier-refusal-notice.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let storeA = "";
let storeA2 = "";
const productCleanups: (() => Promise<void>)[] = [];
const NOW = new Date("2026-12-05T13:00:00Z");

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  storeA = (
    await upsertStoreConnection(database, testStoreInput(tenants.tenantA, `shop-${randomUUID()}`))
  ).id;
  storeA2 = (
    await upsertStoreConnection(database, testStoreInput(tenants.tenantA, `shop-${randomUUID()}`))
  ).id;
});

afterAll(async () => {
  await tenants.cleanup();
  for (const cleanup of productCleanups) {
    await cleanup();
  }
  await database.$client.end();
});

/** A listing of tenant A refused on its store, with who has to act on it. */
async function refusedListing(fixedBy: "supplier" | "title" | null, stores = [storeA]) {
  const product = await createTestSupplierProduct(database, {
    sku: `NOTICE-${randomUUID().slice(0, 8)}`,
    title: "Batom matte",
    costCents: 1000,
    suggestedPriceCents: 2500,
  });
  productCleanups.push(product.cleanup);
  const created = await createListingWithTargets(
    database,
    tenants.tenantA,
    {
      supplierProductId: product.productId,
      title: "Batom matte",
      description: "Descrição",
      priceCents: 2500,
    },
    stores,
  );
  const [targetId] = created.targetIds;
  if (targetId === undefined) {
    throw new Error("target not created");
  }
  for (const id of created.targetIds) {
    await claimTargetForPublishing(database, id);
    await markTargetFailed(database, id, "Falta no cadastro do fornecedor: Marca.", {
      final: true,
      fixedBy,
    });
  }
  return {
    listingId: created.listingId,
    targetId,
    targetIds: created.targetIds,
    supplierId: product.supplierId,
  };
}

async function targetOf(targetId: string) {
  const [row] = await database
    .select({
      errorFixedBy: listingTargets.errorFixedBy,
      supplierNotifiedAt: listingTargets.supplierNotifiedAt,
    })
    .from(listingTargets)
    .where(eq(listingTargets.id, targetId));
  return row;
}

describe("telling the supplier about a refusal of its data", () => {
  it("finds the refusal with the product, the store and the reason", async () => {
    const { listingId, targetId, supplierId } = await refusedListing("supplier");

    const refusal = await findSupplierRefusal(database, tenants.tenantA, listingId);

    expect(refusal).toMatchObject({
      listingTitle: "Batom matte",
      refusals: [{ reason: "Falta no cadastro do fornecedor: Marca." }],
      storeConnectionId: storeA,
      supplierId,
      targetIds: [targetId],
    });
  });

  it("brings what every refused store lacks, since all of them are marked as told", async () => {
    const { listingId, targetIds } = await refusedListing("supplier", [storeA, storeA2]);

    const refusal = await findSupplierRefusal(database, tenants.tenantA, listingId);

    expect(refusal.refusals).toHaveLength(2);
    expect(refusal.targetIds.toSorted()).toEqual([...targetIds].toSorted());
  });

  it("never finds another tenant's listing", async () => {
    const { listingId } = await refusedListing("supplier");

    const finding = findSupplierRefusal(database, tenants.tenantB, listingId);

    await expect(finding).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("refuses a listing the supplier has nothing to correct on", async () => {
    const { listingId } = await refusedListing("title");

    const finding = findSupplierRefusal(database, tenants.tenantA, listingId);

    await expect(finding).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("marks the notice once, so a double click sends one", async () => {
    const { listingId, targetId } = await refusedListing("supplier");

    const first = await claimSupplierRefusalNotice(database, tenants.tenantA, [targetId], NOW);
    const second = await claimSupplierRefusalNotice(database, tenants.tenantA, [targetId], NOW);

    expect([first, second]).toEqual([1, 0]);
    await expect(findSupplierRefusal(database, tenants.tenantA, listingId)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("brings the notice back when it could not be sent", async () => {
    const { targetId } = await refusedListing("supplier");
    await claimSupplierRefusalNotice(database, tenants.tenantA, [targetId], NOW);

    await releaseSupplierRefusalNotice(database, tenants.tenantA, [targetId], NOW);

    expect((await targetOf(targetId))?.supplierNotifiedAt).toBeNull();
  });

  it("clears who fixes it and the notice when the reseller tries again", async () => {
    const { listingId, targetId } = await refusedListing("supplier");
    await claimSupplierRefusalNotice(database, tenants.tenantA, [targetId], NOW);

    await resetListingErrorsForRetry(database, tenants.tenantA, [listingId], { billing: null });

    expect(await targetOf(targetId)).toEqual({ errorFixedBy: null, supplierNotifiedAt: null });
  });
});
