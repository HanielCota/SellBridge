import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LISTING_REMOVAL_UNDO_WINDOW_IN_MS } from "@sellbridge/shared/schemas";
import { listings, listingTargets, orderItems, orders, storeConnections } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testStoreInput,
} from "../testing/fixtures.ts";
import {
  BLOCKED_SHOPEE_ITEM_REFUSAL,
  cancelListingRemoval,
  CREATION_IN_DOUBT_REFUSAL,
  findStaleListingRemovals,
  finishTargetRemoval,
  OPEN_ORDER_REFUSAL,
  refuseTargetRemoval,
  requestListingRemoval,
  SHARED_SHOPEE_ITEM_REFUSAL,
  shopeeGroupRemovalRefusal,
  targetsDueForRemoval,
} from "./listing-removal.ts";
import {
  claimTargetForPublishing,
  createListingWithTargets,
  markTargetListingEnded,
} from "./listings.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
const productCleanups: Array<() => Promise<void>> = [];
let tenantId = "";
let firstStoreId = "";
let secondStoreId = "";

type TargetStatus = (typeof listingTargets.$inferSelect)["status"];
type OrderStatus = (typeof orders.$inferSelect)["status"];

const REQUESTED_AT = new Date("2026-12-08T12:00:00Z");
const AFTER_UNDO_WINDOW = new Date(REQUESTED_AT.getTime() + LISTING_REMOVAL_UNDO_WINDOW_IN_MS + 1);
const WITHIN_UNDO_WINDOW = new Date(REQUESTED_AT.getTime() + 2_000);

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  tenantId = tenants.tenantA;
  firstStoreId = (
    await upsertStoreConnection(database, testStoreInput(tenantId, `shop-delete-${tenantId}`))
  ).id;
  secondStoreId = (
    await upsertStoreConnection(database, testStoreInput(tenantId, `shop-delete-2-${tenantId}`))
  ).id;
});

afterAll(async () => {
  await tenants.cleanup();
  for (const cleanup of productCleanups) {
    await cleanup();
  }
  await database.$client.end();
});

async function publication(
  statuses: readonly TargetStatus[],
  changes: Partial<typeof listingTargets.$inferInsert> = {},
) {
  const stores = [firstStoreId, secondStoreId].slice(0, statuses.length);
  // A product is published once per store, so each publication sells its own product.
  const catalog = await createTestSupplierProduct(database, {
    sku: `DELETE-${randomUUID()}`,
    title: "Botinha infantil",
    costCents: 1000,
    suggestedPriceCents: 2500,
  });
  productCleanups.push(catalog.cleanup);
  const created = await createListingWithTargets(
    database,
    tenantId,
    { supplierProductId: catalog.productId, title: "Botinha", description: "", priceCents: 2790 },
    stores,
  );
  for (const [index, targetId] of created.targetIds.entries()) {
    await database
      .update(listingTargets)
      .set({ status: statuses[index] ?? "published", externalId: `MOCK-${targetId}`, ...changes })
      .where(eq(listingTargets.id, targetId));
  }
  return { ...created, productId: catalog.productId };
}

async function sellFrom(targetId: string, status: OrderStatus) {
  const [order] = await database
    .insert(orders)
    .values({
      tenantId,
      storeConnectionId: firstStoreId,
      externalOrderId: randomUUID(),
      status,
      totalCents: 2790,
      orderedAt: REQUESTED_AT,
    })
    .returning({ id: orders.id });
  if (order === undefined) {
    throw new Error("Test order was not created");
  }
  await database.insert(orderItems).values({
    tenantId,
    orderId: order.id,
    listingTargetId: targetId,
    title: "Botinha",
    quantity: 1,
    unitPriceCents: 2790,
    unitCostCents: 1000,
  });
}

async function targetRows(targetIds: readonly string[]) {
  return database
    .select({
      id: listingTargets.id,
      status: listingTargets.status,
      removalRequestedAt: listingTargets.removalRequestedAt,
      removalError: listingTargets.removalError,
      pauseReason: listingTargets.pauseReason,
    })
    .from(listingTargets)
    .where(inArray(listingTargets.id, [...targetIds]));
}

async function listingExists(listingId: string): Promise<boolean> {
  const rows = await database
    .select({ id: listings.id })
    .from(listings)
    .where(eq(listings.id, listingId));
  return rows.length > 0;
}

describe("asking to delete publications", () => {
  it.each<TargetStatus>(["published", "paused", "error", "pending"])(
    "accepts a %s publication and marks every store",
    async (status) => {
      const { listingId, targetIds } = await publication([status, status]);

      const result = await requestListingRemoval(database, tenantId, [listingId], REQUESTED_AT);

      expect(result).toEqual({ requested: [listingId], refused: [] });
      const rows = await targetRows(targetIds);
      expect(rows.map((row) => row.removalRequestedAt)).toEqual([REQUESTED_AT, REQUESTED_AT]);
    },
  );

  it.each<OrderStatus>(["pending", "paid", "shipped"])(
    "refuses a publication with a %s order the buyer has not received",
    async (orderStatus) => {
      const { listingId, targetIds } = await publication(["published"]);
      await sellFrom(targetIds[0] ?? "", orderStatus);

      const result = await requestListingRemoval(database, tenantId, [listingId], REQUESTED_AT);

      expect(result.refused).toEqual([{ listingId, reason: OPEN_ORDER_REFUSAL }]);
      const [row] = await targetRows(targetIds);
      expect(row?.removalRequestedAt).toBeNull();
    },
  );

  it.each<OrderStatus>(["delivered", "cancelled", "returned"])(
    "accepts a publication whose only order is %s",
    async (orderStatus) => {
      const { listingId, targetIds } = await publication(["published"]);
      await sellFrom(targetIds[0] ?? "", orderStatus);

      const result = await requestListingRemoval(database, tenantId, [listingId], REQUESTED_AT);

      expect(result.requested).toEqual([listingId]);
    },
  );

  it("refuses a publication whose item creation is still unconfirmed", async () => {
    const { listingId } = await publication(["error"], {
      externalId: null,
      creationStartedAt: REQUESTED_AT,
    });

    const result = await requestListingRemoval(database, tenantId, [listingId], REQUESTED_AT);

    expect(result.refused).toEqual([{ listingId, reason: CREATION_IN_DOUBT_REFUSAL }]);
  });

  it("refuses one colour of a Shopee item and accepts the whole item", async () => {
    const groupId = randomUUID();
    const pink = await publication(["published"], { shopeeGroupId: groupId });
    const blue = await publication(["published"], { shopeeGroupId: groupId });

    const alone = await requestListingRemoval(database, tenantId, [pink.listingId], REQUESTED_AT);
    const whole = await requestListingRemoval(
      database,
      tenantId,
      [pink.listingId, blue.listingId],
      REQUESTED_AT,
    );

    expect(alone.refused).toEqual([
      { listingId: pink.listingId, reason: SHARED_SHOPEE_ITEM_REFUSAL },
    ]);
    expect(whole.requested).toEqual([pink.listingId, blue.listingId]);
  });

  it("refuses only the listing with a problem and accepts the others in the same batch", async () => {
    const sold = await publication(["published"]);
    const free = await publication(["published"]);
    await sellFrom(sold.targetIds[0] ?? "", "paid");

    const result = await requestListingRemoval(
      database,
      tenantId,
      [sold.listingId, free.listingId],
      REQUESTED_AT,
    );

    expect(result).toEqual({
      requested: [free.listingId],
      refused: [{ listingId: sold.listingId, reason: OPEN_ORDER_REFUSAL }],
    });
  });

  it("keeps every colour when a shared Shopee item has an open order", async () => {
    const shopeeGroupId = randomUUID();
    const pink = await publication(["published"], { shopeeGroupId });
    const blue = await publication(["published"], { shopeeGroupId });
    await sellFrom(blue.targetIds[0] ?? "", "paid");

    const result = await requestListingRemoval(
      database,
      tenantId,
      [pink.listingId, blue.listingId],
      REQUESTED_AT,
    );

    expect(result.requested).toEqual([]);
    expect(result.refused).toEqual([
      { listingId: blue.listingId, reason: OPEN_ORDER_REFUSAL },
      { listingId: pink.listingId, reason: expect.any(String) },
    ]);
  });

  it("does not restart an existing removal window", async () => {
    const { listingId, targetIds } = await publication(["published"]);
    await requestListingRemoval(database, tenantId, [listingId], REQUESTED_AT);

    const duplicate = await requestListingRemoval(
      database,
      tenantId,
      [listingId],
      WITHIN_UNDO_WINDOW,
    );

    expect(duplicate.requested).toEqual([]);
    expect((await targetRows(targetIds))[0]?.removalRequestedAt).toEqual(REQUESTED_AT);
  });

  it("refuses another tenant's publication with NOT_FOUND", async () => {
    const { listingId } = await publication(["published"]);

    const attempt = requestListingRemoval(database, tenants.tenantB, [listingId], REQUESTED_AT);

    await expect(attempt).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("keeps a pending publication from being created while it waits to be deleted", async () => {
    const { listingId, targetIds } = await publication(["pending"], { externalId: null });
    await requestListingRemoval(database, tenantId, [listingId], REQUESTED_AT);

    const claimed = await claimTargetForPublishing(database, targetIds[0] ?? "");

    expect(claimed).toBe(false);
  });
});

describe("undoing a deletion", () => {
  it("keeps the publication within the undo window", async () => {
    const { listingId, targetIds } = await publication(["published"]);
    await requestListingRemoval(database, tenantId, [listingId], REQUESTED_AT);

    const kept = await cancelListingRemoval(database, tenantId, [listingId], {
      now: WITHIN_UNDO_WINDOW,
    });

    expect(kept).toEqual([listingId]);
    const [row] = await targetRows(targetIds);
    expect(row?.removalRequestedAt).toBeNull();
  });

  it("refuses to undo once the deletion went to the store", async () => {
    const { listingId } = await publication(["published"]);
    await requestListingRemoval(database, tenantId, [listingId], REQUESTED_AT);

    const attempt = cancelListingRemoval(database, tenantId, [listingId], {
      now: AFTER_UNDO_WINDOW,
    });

    await expect(attempt).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("ending a deletion", () => {
  it("recovers one stale request per listing and excludes requests newer than the cutoff", async () => {
    const stale = await publication(["published", "published"]);
    const recent = await publication(["published"]);
    await requestListingRemoval(database, tenantId, [stale.listingId], REQUESTED_AT);
    await requestListingRemoval(database, tenantId, [recent.listingId], WITHIN_UNDO_WINDOW);

    const requests = await findStaleListingRemovals(database, REQUESTED_AT);

    expect(requests.filter((row) => row.listingId === stale.listingId)).toEqual([
      { tenantId, listingId: stale.listingId, requestedAt: REQUESTED_AT },
    ]);
    expect(requests.some((row) => row.listingId === recent.listingId)).toBe(false);
  });

  it("hands the worker only stores past the undo window", async () => {
    const { listingId } = await publication(["published"]);
    await requestListingRemoval(database, tenantId, [listingId], REQUESTED_AT);

    const early = await targetsDueForRemoval(database, tenantId, listingId, WITHIN_UNDO_WINDOW);
    const due = await targetsDueForRemoval(database, tenantId, listingId, AFTER_UNDO_WINDOW);
    const otherTenant = await targetsDueForRemoval(
      database,
      tenants.tenantB,
      listingId,
      AFTER_UNDO_WINDOW,
    );

    expect(early).toEqual([]);
    expect(due.map((target) => target.title)).toEqual(["Botinha"]);
    expect(otherTenant).toEqual([]);
  });

  it.each(["sale", "undo"] as const)(
    "protects the shared item after a sibling %s",
    async (event) => {
      const shopeeGroupId = randomUUID();
      const pink = await publication(["published"], { shopeeGroupId });
      const blue = await publication(["published"], { shopeeGroupId });
      await requestListingRemoval(
        database,
        tenantId,
        [pink.listingId, blue.listingId],
        REQUESTED_AT,
      );
      if (event === "sale") {
        await sellFrom(blue.targetIds[0] ?? "", "paid");
      }
      if (event === "undo") {
        await cancelListingRemoval(database, tenantId, [blue.listingId], {
          now: WITHIN_UNDO_WINDOW,
        });
      }

      const [due] = await targetsDueForRemoval(
        database,
        tenantId,
        pink.listingId,
        AFTER_UNDO_WINDOW,
      );

      if (due === undefined) {
        throw new Error("Expected a target for the other colour");
      }
      const expected = event === "sale" ? OPEN_ORDER_REFUSAL : BLOCKED_SHOPEE_ITEM_REFUSAL;
      expect(await shopeeGroupRemovalRefusal(database, due)).toEqual(expected);
    },
  );

  it("removes the listing once its last store is gone", async () => {
    const { listingId, targetIds } = await publication(["published", "paused"]);
    await requestListingRemoval(database, tenantId, [listingId], REQUESTED_AT);
    const [first, second] = targetIds;

    const afterFirst = await finishTargetRemoval(database, { targetId: first ?? "", listingId });
    const afterSecond = await finishTargetRemoval(database, { targetId: second ?? "", listingId });

    expect(afterFirst.listingRemoved).toBe(false);
    expect(afterSecond.listingRemoved).toBe(true);
    expect(await listingExists(listingId)).toBe(false);
  });

  it("does not remove a store whose deletion was undone", async () => {
    const { listingId, targetIds } = await publication(["published"]);
    const targetId = targetIds[0] ?? "";

    const result = await finishTargetRemoval(database, { targetId, listingId });

    expect(result.listingRemoved).toBe(false);
    expect(await targetRows([targetId])).toHaveLength(1);
  });

  it("keeps a refused publication paused with the store's reason", async () => {
    const { listingId, targetIds } = await publication(["published"]);
    await requestListingRemoval(database, tenantId, [listingId], REQUESTED_AT);
    const targetId = targetIds[0] ?? "";

    await refuseTargetRemoval(database, targetId, "Está em promoção na Shopee.");

    expect(await targetRows([targetId])).toEqual([
      {
        id: targetId,
        status: "paused",
        removalRequestedAt: null,
        removalError: "Está em promoção na Shopee.",
        pauseReason: "removal_refused",
      },
    ]);
  });

  it("keeps a refused publication that never went live in its own state", async () => {
    const { listingId, targetIds } = await publication(["error"]);
    await requestListingRemoval(database, tenantId, [listingId], REQUESTED_AT);
    const targetId = targetIds[0] ?? "";

    await refuseTargetRemoval(database, targetId, "A loja recusou.");

    const [row] = await targetRows([targetId]);
    expect(row?.status).toBe("error");
    expect(row?.removalError).toBe("A loja recusou.");
  });
});

async function publishAgain(productId: string) {
  return createListingWithTargets(
    database,
    tenantId,
    { supplierProductId: productId, title: "Botinha", description: "", priceCents: 2790 },
    [firstStoreId],
  );
}

async function deleteForGood(listingId: string, targetId: string) {
  await requestListingRemoval(database, tenantId, [listingId], REQUESTED_AT);
  await finishTargetRemoval(database, { targetId, listingId });
}

describe("publishing a product again after its publication is deleted", () => {
  it("lets the reseller publish the same product on the same store once it is deleted", async () => {
    const { listingId, productId, targetIds } = await publication(["published"]);
    const [targetId] = targetIds;
    if (targetId === undefined) {
      throw new Error("Publication without a store");
    }

    await deleteForGood(listingId, targetId);
    const again = await publishAgain(productId);

    expect(again.targetIds).toHaveLength(1);
  });

  it("asks to delete an ad the marketplace already ended before publishing it again", async () => {
    const { listingId, productId, targetIds } = await publication(["published"]);
    const [targetId] = targetIds;
    if (targetId === undefined) {
      throw new Error("Publication without a store");
    }
    await markTargetListingEnded(database, targetId, "O anúncio foi apagado na Shopee.");

    await expect(publishAgain(productId)).rejects.toThrow("Este produto já está publicado");
    await deleteForGood(listingId, targetId);
    const again = await publishAgain(productId);

    expect(again.targetIds).toHaveLength(1);
  });
});

it("refuses live TikTok items before queueing but permits local drafts", async () => {
  const live = await publication(["published"]);
  const local = await publication(["error"], { externalId: null });
  await database
    .update(storeConnections)
    .set({ marketplace: "tiktok_shop" })
    .where(eq(storeConnections.id, firstStoreId));
  try {
    const result = await requestListingRemoval(database, tenantId, [
      live.listingId,
      local.listingId,
    ]);
    expect(result.requested).toEqual([local.listingId]);
    expect(result.refused).toEqual([
      { listingId: live.listingId, reason: expect.stringContaining("TikTok Shop") },
    ]);
  } finally {
    await database
      .update(storeConnections)
      .set({ marketplace: "mock" })
      .where(eq(storeConnections.id, firstStoreId));
  }
});
