import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { problemEvents, serverLogs, storeConnections, webhookEvents } from "../schema/index.ts";
import { createTestDatabase, createTestTenants } from "../testing/fixtures.ts";
import {
  countStoreConnectionProblems,
  getMarketplaceHealthFacts,
  listStoreConnectionsOverview,
  type StoreConnectionOverview,
} from "./marketplace-health.ts";

const database = createTestDatabase();
const run = randomUUID();
const tenants = await createTestTenants(database, 1);
const tenantId = tenants.ids[0] ?? "";
const storeIds = {
  working: randomUUID(),
  expired: randomUUID(),
  refreshFailed: randomUUID(),
  disconnected: randomUUID(),
  mercadoLivre: randomUUID(),
};
const webhookIds: string[] = [];
const problemFingerprints = [`fp-${run}-a`, `fp-${run}-b`];
const logEvent = "shopee.refused";
const logVersion = `test-${run}`;
const refusalCode = `error_param_${run.slice(0, 8)}`;
const HOUR_MILLISECONDS = 3_600_000;

function store(id: string, overrides: Partial<typeof storeConnections.$inferInsert>) {
  return {
    id,
    tenantId,
    marketplace: "shopee" as const,
    externalShopId: `shop-${id}`,
    shopName: `Loja ${id.slice(0, 6)}`,
    ...overrides,
  };
}

function mercadoLivreRefusal(loggedAt: Date, status: number, message: string) {
  return {
    loggedAt,
    service: "web" as const,
    level: "warn" as const,
    event: "mercado_livre.refused",
    version: logVersion,
    line: JSON.stringify({
      level: "warn",
      event: "mercado_livre.refused",
      status,
      path: "/x",
      message,
    }),
  };
}

beforeAll(async () => {
  await database
    .insert(storeConnections)
    .values([
      store(storeIds.working, { status: "connected" }),
      store(storeIds.expired, { status: "expired" }),
      store(storeIds.refreshFailed, { status: "connected", lastError: "Tempo esgotado" }),
      store(storeIds.disconnected, { status: "disconnected" }),
      store(storeIds.mercadoLivre, { marketplace: "mercado_livre", status: "error" }),
    ]);
  const now = new Date();
  const [webhook] = await database
    .insert(webhookEvents)
    .values({
      marketplace: "shopee",
      externalEventId: `event-${run}`,
      topic: "order_status_push",
      rawPayload: {},
      signatureValid: true,
      receivedAt: now,
    })
    .returning({ id: webhookEvents.id });
  webhookIds.push(webhook?.id ?? "");
  const problem = {
    service: "worker" as const,
    area: "publishing" as const,
    event: "listing.publish_failed",
    tenantId,
    storeConnectionId: storeIds.working,
    context: {},
    firstSeenAt: now,
    lastSeenAt: now,
  };
  await database.insert(problemEvents).values([
    // Far more than any other problem in the shared test database, so it tops the list.
    {
      ...problem,
      message: `Anúncio bloqueado ${run}`,
      fingerprint: problemFingerprints[0] ?? "",
      occurrences: 900_000,
    },
    {
      ...problem,
      message: `Antigo ${run}`,
      fingerprint: problemFingerprints[1] ?? "",
      firstSeenAt: new Date(now.getTime() - 3 * 86_400_000),
      lastSeenAt: new Date(now.getTime() - 3 * 86_400_000),
    },
  ]);
  // In the future, so no other log of the shared database is later than them.
  await database
    .insert(serverLogs)
    .values([
      mercadoLivreRefusal(
        new Date(now.getTime() + 2 * HOUR_MILLISECONDS),
        400,
        "user 1 does Not have me2 enabled",
      ),
      mercadoLivreRefusal(
        new Date(now.getTime() + 3 * HOUR_MILLISECONDS),
        403,
        "At least one policy returned UNAUTHORIZED.",
      ),
      mercadoLivreRefusal(
        new Date(now.getTime() + 4 * HOUR_MILLISECONDS),
        429,
        "Too many requests",
      ),
    ]);
  await database.insert(serverLogs).values(
    [1, 2].map(() => ({
      loggedAt: now,
      service: "worker" as const,
      level: "warn" as const,
      event: logEvent,
      version: logVersion,
      line: JSON.stringify({
        level: "warn",
        event: logEvent,
        status: 200,
        error: refusalCode,
        message: "Item status error",
      }),
    })),
  );
});

afterAll(async () => {
  await database.delete(webhookEvents).where(inArray(webhookEvents.id, webhookIds));
  await database
    .delete(problemEvents)
    .where(inArray(problemEvents.fingerprint, problemFingerprints));
  await database.delete(serverLogs).where(inArray(serverLogs.version, [logVersion]));
  await tenants.cleanup();
});

async function allStores(query: {
  marketplace?: "shopee" | "mercado_livre";
  onlyProblems: boolean;
}) {
  const stores: StoreConnectionOverview[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await listStoreConnectionsOverview(database, {
      ...query,
      cursor,
      limit: 2,
      ordersSince: new Date(0),
    });
    stores.push(...page.items);
    if (page.nextCursor === null) {
      return stores;
    }
    cursor = page.nextCursor;
  }
}

function ours(stores: readonly StoreConnectionOverview[]) {
  const ids = new Set<string>(Object.values(storeIds));
  return stores.filter((item) => ids.has(item.id));
}

describe("getMarketplaceHealthFacts", () => {
  it("reads the latest notice, the stores to reconnect and the failures of the window", async () => {
    const since = new Date(Date.now() - 86_400_000);

    const facts = await getMarketplaceHealthFacts(database, "shopee", since, since);

    expect(facts.lastNoticeAt).not.toBeNull();
    expect(facts.storesNeedingReconnect).toBeGreaterThanOrEqual(1);
    expect(facts.topFailures[0]).toMatchObject({
      code: null,
      message: `Anúncio bloqueado ${run}`,
      count: 900_000,
    });
    expect(facts.topFailures.some((group) => group.message === `Antigo ${run}`)).toBe(false);
    expect(facts.failureCount).toBeGreaterThanOrEqual(900_002);
  });

  it("groups the marketplace's own refusals by error and message", async () => {
    const since = new Date(Date.now() - 86_400_000);

    const shopee = await getMarketplaceHealthFacts(database, "shopee", since, since);
    const mercadoLivre = await getMarketplaceHealthFacts(database, "mercado_livre", since, since);

    expect(shopee.topFailures).toContainEqual(
      expect.objectContaining({ code: refusalCode, message: "Item status error", count: 2 }),
    );
    expect(mercadoLivre.topFailures.some((group) => group.code === refusalCode)).toBe(false);
  });
});

describe("lastRequestRefusedAt", () => {
  it("dates the latest request Mercado Livre read and refused, not the access or pace refusals", async () => {
    const since = new Date(Date.now() - 86_400_000);

    const facts = await getMarketplaceHealthFacts(database, "mercado_livre", since, since);

    const refusedAt = facts.lastRequestRefusedAt?.getTime() ?? 0;
    expect(refusedAt).toBeGreaterThan(Date.now() + HOUR_MILLISECONDS);
    expect(refusedAt).toBeLessThan(Date.now() + 2.5 * HOUR_MILLISECONDS);
  });

  it("stays empty for Shopee, which refuses with status 200", async () => {
    const facts = await getMarketplaceHealthFacts(database, "shopee", new Date(0), new Date(0));

    expect(facts.lastRequestRefusedAt).toBeNull();
  });
});

describe("listStoreConnectionsOverview", () => {
  it("lists every store page after page, problems first and disconnected last", async () => {
    const stores = ours(await allStores({ marketplace: "shopee", onlyProblems: false }));

    expect(stores.map((item) => item.id)).toEqual([
      ...[storeIds.expired, storeIds.refreshFailed].toSorted(),
      storeIds.working,
      storeIds.disconnected,
    ]);
    expect(stores[0]?.customerName).toMatch(/^Tenant de teste/);
  });

  it("keeps only the stores that need the team", async () => {
    const stores = ours(await allStores({ onlyProblems: true }));

    expect(stores.map((item) => item.id).toSorted()).toEqual(
      [storeIds.expired, storeIds.refreshFailed, storeIds.mercadoLivre].toSorted(),
    );
  });

  it("filters by marketplace", async () => {
    const stores = ours(await allStores({ marketplace: "mercado_livre", onlyProblems: false }));

    expect(stores.map((item) => item.id)).toEqual([storeIds.mercadoLivre]);
  });
});

describe("countStoreConnectionProblems", () => {
  it("counts the stores that need the team, also per marketplace", async () => {
    const all = await countStoreConnectionProblems(database, undefined);
    const shopee = await countStoreConnectionProblems(database, "shopee");

    expect(all).toBeGreaterThanOrEqual(3);
    expect(shopee).toBeGreaterThanOrEqual(2);
    expect(all).toBeGreaterThan(shopee);
  });
});
