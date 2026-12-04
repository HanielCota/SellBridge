import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import { marketplaceError } from "@sellbridge/marketplaces";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPublishedTestTarget,
  createTestProduct,
  createTestStore,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import { createStockPriceSyncProcessor } from "./stock-price-sync.ts";

const environment = createWorkerTestEnvironment();
const { database, connectors, cipher } = environment;
const RUN = randomUUID().slice(0, 8);
/** Refused the same way on every try (a Shopee answer the client cannot read). */
const BROKEN_ITEM = `BACKOFF-${RUN}-BROKEN`;
/** Refused by a passing outage (a timeout). */
const SLOW_ITEM = `BACKOFF-${RUN}-SLOW`;

let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let catalog: Awaited<ReturnType<typeof createTestProduct>>;
let brokenTargetId = "";
const attempts = new Map<string, number>();
let brokenItemRefused = true;

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  catalog = await createTestProduct(database, {
    sku: `BACKOFF-${RUN}`,
    title: "Produto com anúncio recusado",
    stock: 5,
  });
  const store = await createTestStore(environment, tenants.first);
  const target = (title: string, externalId: string) =>
    createPublishedTestTarget(database, {
      tenantId: tenants.first,
      productId: catalog.productId,
      storeId: store.id,
      title,
      externalId,
    });
  brokenTargetId = await target("Anúncio sempre recusado", BROKEN_ITEM);
  await target("Anúncio com a Shopee fora do ar", SLOW_ITEM);
});

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  await database.$client.end();
});

const sync = createStockPriceSyncProcessor({
  database,
  connectors: {
    ...connectors,
    mock: {
      ...connectors.mock,
      updateStockPrice: async (...parameters) => {
        const [credentials, update] = parameters;
        attempts.set(update.externalId, (attempts.get(update.externalId) ?? 0) + 1);
        if (update.externalId === BROKEN_ITEM && brokenItemRefused) {
          throw marketplaceError("Resposta inesperada da Shopee", { retryable: false });
        }
        if (update.externalId === SLOW_ITEM) {
          throw marketplaceError("A Shopee demorou para responder.", { retryable: true });
        }
        await connectors.mock.updateStockPrice(credentials, update);
      },
    },
  },
  cipher,
  acquireRateLimit: async () => {},
  safetyUnits: 0,
  showcaseUnits: 0,
});

async function brokenTarget() {
  return database.query.listingTargets.findFirst({
    where: eq(schema.listingTargets.id, brokenTargetId),
  });
}

describe("stock-price-sync backoff", () => {
  it("rests a listing that keeps failing the same way instead of trying it every run", async () => {
    const secondRunStart = Date.now();

    await sync();
    await sync();
    await sync();

    expect(attempts.get(BROKEN_ITEM)).toBe(2);
    expect(attempts.get(SLOW_ITEM)).toBe(3);
    const row = await brokenTarget();
    expect(row?.syncPermanentFailures).toBe(2);
    const retryAfter = row?.syncRetryAfter?.getTime() ?? 0;
    expect(retryAfter - secondRunStart).toBeGreaterThan(29 * 60 * 1000);
  });

  it("syncs a rested listing again once the rest is over and clears its backoff", async () => {
    brokenItemRefused = false;
    await database
      .update(schema.listingTargets)
      .set({ syncRetryAfter: new Date(Date.now() - 1000) })
      .where(eq(schema.listingTargets.id, brokenTargetId));

    await sync();

    const row = await brokenTarget();
    expect(row).toMatchObject({ syncPermanentFailures: 0, syncRetryAfter: null, syncError: null });
    expect(row?.syncedStock).not.toBeNull();
  });
});
