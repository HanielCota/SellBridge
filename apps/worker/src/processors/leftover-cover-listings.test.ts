import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import {
  findTargetsNeedingSync,
  resetListingErrorsForRetry,
} from "@sellbridge/database/repositories";
import type { ShopeeItemStanding } from "@sellbridge/marketplaces";
import { marketplaceError } from "@sellbridge/marketplaces";
import { AI_COVER_WAITING_REASON, COVER_CHOICE_NEEDED_REASON } from "@sellbridge/shared/listing-ai";
import { CLOSED_LISTING_REASON } from "@sellbridge/shared/listing-rules";
import { SHOPEE_BANNED_NOTICE } from "@sellbridge/shared/shopee-attributes";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createTestProduct,
  createTestStore,
  createTestTarget,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import {
  type LeftoverCoverDependencies,
  settleLeftoverCoverListings,
} from "./leftover-cover-listings.ts";

const environment = createWorkerTestEnvironment();
const { database, cipher } = environment;
const BEFORE_THE_CLOSING = new Date("2026-12-04T15:00:00Z");
const AFTER_THE_CLOSING = new Date("2026-12-24T02:39:00Z");
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let product: Awaited<ReturnType<typeof createTestProduct>>;
let activeProduct: Awaited<ReturnType<typeof createTestProduct>>;

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  product = await createTestProduct(database, {
    sku: `LEFTOVER-${randomUUID().slice(0, 8)}`,
    title: "Tênis casual",
    stock: 7,
  });
  await database
    .update(schema.suppliers)
    .set({ active: false })
    .where(eq(schema.suppliers.id, product.supplierId));
  activeProduct = await createTestProduct(database, {
    sku: `LEFTOVER-ACTIVE-${randomUUID().slice(0, 8)}`,
    title: "Bolsa de couro",
    stock: 7,
  });
});

afterAll(async () => {
  await tenants.cleanup();
  await product.cleanup();
  await activeProduct.cleanup();
  await database.$client.end();
});

async function shopeeStore(status: "connected" | "disconnected" = "connected") {
  const store = await createTestStore(environment, tenants.first, status);
  await database
    .update(schema.storeConnections)
    .set({ marketplace: "shopee" })
    .where(eq(schema.storeConnections.id, store.id));
  return store.id;
}

type TargetFields = Partial<typeof schema.listingTargets.$inferInsert>;

/** A publication stopped at the AI cover that Shopee had already taken before the closing. */
async function leftover(
  storeId: string,
  fields: TargetFields = {},
  productId: string = product.productId,
) {
  const id = await createTestTarget(database, {
    tenantId: tenants.first,
    productId,
    storeId,
    title: "Tênis casual",
  });
  await database
    .update(schema.listingTargets)
    .set({
      status: "error",
      errorReason: COVER_CHOICE_NEEDED_REASON,
      externalId: `item-${id}`,
      createdAt: BEFORE_THE_CLOSING,
      ...fields,
    })
    .where(eq(schema.listingTargets.id, id));
  return id;
}

async function rowOf(id: string) {
  const row = await database.query.listingTargets.findFirst({
    where: eq(schema.listingTargets.id, id),
  });
  if (row === undefined) {
    throw new Error(`Target ${id} not found`);
  }
  return row;
}

function run(standing: ShopeeItemStanding | Error) {
  const readStanding = vi.fn<LeftoverCoverDependencies["readStanding"]>(async () => {
    if (standing instanceof Error) {
      throw standing;
    }
    return standing;
  });
  const done = settleLeftoverCoverListings({
    database,
    cipher,
    acquireRateLimit: async () => {},
    readStanding,
  });
  return { done, readStanding };
}

describe("settleLeftoverCoverListings", () => {
  it("ends for good a publication whose item Shopee no longer has", async () => {
    const id = await leftover(await shopeeStore());

    await run("gone").done;

    const row = await rowOf(id);
    expect(row).toMatchObject({ status: "error", errorReason: CLOSED_LISTING_REASON });
    expect(row.closedAt).not.toBeNull();
  });

  it("leaves an active supplier's publication that still sells for the owner to decide", async () => {
    const id = await leftover(await shopeeStore(), {}, activeProduct.productId);
    const before = await rowOf(id);

    const summary = await run("selling").done;

    expect(summary).toMatchObject({ undecided: 1, resumed: 0, closed: 0 });
    expect(await rowOf(id)).toEqual(before);
    await database.delete(schema.listingTargets).where(eq(schema.listingTargets.id, id));
  });

  it("ends an active supplier's publication whose item Shopee no longer has", async () => {
    const id = await leftover(await shopeeStore(), {}, activeProduct.productId);

    await run("gone").done;

    expect((await rowOf(id)).closedAt).not.toBeNull();
  });

  it("pauses a switched-off supplier's publication that still sells, so its stock goes to zero", async () => {
    const id = await leftover(await shopeeStore(), { externalId: "58224350619" });

    await run("selling").done;

    expect(await rowOf(id)).toMatchObject({
      status: "paused",
      pauseReason: "supplier_unavailable",
      errorReason: null,
      externalId: "58224350619",
      closedAt: null,
    });
    const syncs = await findTargetsNeedingSync(database, 10_000);
    expect(syncs.find(({ targetId }) => targetId === id)).toMatchObject({
      externalId: "58224350619",
      stock: 0,
    });
  });

  it("shows Shopee's notice on a banned item and lets no retry publish a copy", async () => {
    const id = await leftover(await shopeeStore(), {}, activeProduct.productId);

    await run("banned").done;

    const row = await rowOf(id);
    expect(row).toMatchObject({ status: "error", errorReason: SHOPEE_BANNED_NOTICE });
    const retried = await resetListingErrorsForRetry(database, tenants.first, [row.listingId], {
      billing: null,
    });
    expect(retried).toEqual([]);
  });

  it("leaves an item hidden on Shopee as it is", async () => {
    const id = await leftover(await shopeeStore());

    await run("hidden").done;

    expect(await rowOf(id)).toMatchObject({
      status: "error",
      errorReason: COVER_CHOICE_NEEDED_REASON,
      closedAt: null,
    });
    await database.delete(schema.listingTargets).where(eq(schema.listingTargets.id, id));
  });

  it("settles every colour of a Shopee ad together with a single reading", async () => {
    const storeId = await shopeeStore();
    const shopeeGroupId = randomUUID();
    const first = await leftover(storeId, { shopeeGroupId, externalId: "58224891198:1" });
    const second = await leftover(storeId, { shopeeGroupId, externalId: "58224891198:2" });

    const { done, readStanding } = run("selling");
    await done;

    expect(readStanding).toHaveBeenCalledTimes(1);
    expect((await rowOf(first)).status).toBe("paused");
    expect((await rowOf(second)).status).toBe("paused");
  });

  it("looks for an ad without a code by its group and never resumes it blindly", async () => {
    const shopeeGroupId = randomUUID();
    const id = await leftover(await shopeeStore(), {
      shopeeGroupId,
      externalId: null,
      creationStartedAt: new Date("2026-12-05T19:13:00Z"),
    });

    const selling = run("selling");
    await selling.done;

    expect(selling.readStanding).toHaveBeenCalledWith(expect.anything(), {
      publicationKey: shopeeGroupId,
    });
    expect((await rowOf(id)).status).toBe("error");
    expect((await rowOf(id)).closedAt).toBeNull();

    await run("gone").done;

    expect((await rowOf(id)).closedAt).not.toBeNull();
  });

  it.each([
    ["created after the closing", { createdAt: AFTER_THE_CLOSING }],
    ["never taken by Shopee", { externalId: null }],
    [
      "waiting for its cover by itself",
      { status: "pending", errorReason: AI_COVER_WAITING_REASON },
    ],
    ["stopped for another reason", { errorReason: "Falta o código de barras." }],
    ["being deleted", { removalRequestedAt: new Date() }],
  ] satisfies [string, TargetFields][])(
    "does not touch a publication %s",
    async (_case, fields) => {
      const id = await leftover(await shopeeStore(), fields);
      const before = await rowOf(id);

      const { done, readStanding } = run("gone");
      await done;

      expect(readStanding).not.toHaveBeenCalled();
      expect(await rowOf(id)).toEqual(before);
    },
  );

  it("does not close a publication sent again while Shopee was answering", async () => {
    const id = await leftover(await shopeeStore());

    const summary = await settleLeftoverCoverListings({
      database,
      cipher,
      acquireRateLimit: async () => {},
      readStanding: async () => {
        await database
          .update(schema.listingTargets)
          .set({ status: "pending", errorReason: null })
          .where(eq(schema.listingTargets.id, id));
        return "gone";
      },
    });

    expect(summary).toMatchObject({ changed: 1, closed: 0 });
    expect(await rowOf(id)).toMatchObject({ status: "pending", closedAt: null });
  });

  it("changes nothing and asks for another try when Shopee does not answer", async () => {
    const id = await leftover(await shopeeStore());
    const before = await rowOf(id);

    const { done } = run(marketplaceError("A Shopee não respondeu.", { retryable: true }));

    await expect(done).rejects.toThrow("1 leftover publication");
    expect(await rowOf(id)).toEqual(before);
    await database.delete(schema.listingTargets).where(eq(schema.listingTargets.id, id));
  });

  it("does not ask Shopee about a store without access", async () => {
    const id = await leftover(await shopeeStore("disconnected"));

    const { done, readStanding } = run("gone");

    await expect(done).rejects.toThrow("1 leftover publication");
    expect(readStanding).not.toHaveBeenCalled();
    expect((await rowOf(id)).closedAt).toBeNull();
    await database.delete(schema.listingTargets).where(eq(schema.listingTargets.id, id));
  });
});
