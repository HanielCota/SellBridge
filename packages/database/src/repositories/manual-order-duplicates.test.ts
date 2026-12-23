import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, type Database } from "../client.ts";
import { orders, orderShipments, storeConnections, supplierProducts } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  testStoreInput,
} from "../testing/fixtures.ts";
import { createListingWithTargets, markTargetPublished } from "./listings.ts";
import { type IncomingOrder, recordManualOrder, upsertMarketplaceOrder } from "./orders.ts";
import { ensureManualStore, upsertStoreConnection } from "./stores.ts";

const EXTERNAL_LISTING_ID = "EXT-DUPLICATE";
const CAME_FROM_STORE = /já chegou sozinha da sua loja/;
const LOCK_WAIT_POLL_IN_MS = 50;
const LOCK_WAIT_LIMIT_IN_MS = 5000;
const LOCK_TEST_TIMEOUT_IN_MS = 20_000;

const database = createTestDatabase();
const sideConnections: Database[] = [];
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let catalog: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let tenantId = "";
let otherTenantId = "";
let productId = "";
let shopeeStoreId = "";
let manualShopeeId = "";

async function connectShopee(tenant: string): Promise<string> {
  const store = await upsertStoreConnection(database, {
    ...testStoreInput(tenant, `duplicate-${randomUUID()}`),
    marketplace: "shopee",
  });
  return store.id;
}

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  tenantId = tenants.tenantA;
  otherTenantId = tenants.tenantB;
  catalog = await createTestSupplierProduct(database, {
    sku: "DUPLICATE",
    title: "Bolsa",
    costCents: 1790,
    suggestedPriceCents: 2990,
    stock: 100,
  });
  productId = catalog.productId;
  shopeeStoreId = await connectShopee(tenantId);
  manualShopeeId = await ensureManualStore(database, tenantId, "shopee");
  const listing = await createListingWithTargets(
    database,
    tenantId,
    { supplierProductId: productId, title: "Bolsa", description: "Bolsa", priceCents: 2990 },
    [shopeeStoreId],
  );
  const [targetId] = listing.targetIds;
  if (targetId === undefined) {
    throw new Error("listing target not created");
  }
  await markTargetPublished(database, targetId, {
    externalId: EXTERNAL_LISTING_ID,
    externalUrl: null,
  });
});

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  await Promise.all(sideConnections.map(async (connection) => connection.$client.end()));
  await database.$client.end();
});

function orderNumber(): string {
  return `261223${randomUUID().slice(0, 8).toUpperCase()}`;
}

function syncedSale(externalOrderId: string): IncomingOrder {
  return {
    externalOrderId,
    status: "paid",
    totalCents: 2990,
    buyerName: "Maria",
    orderedAt: new Date("2026-12-23T01:12:00Z"),
    items: [
      {
        externalListingId: EXTERNAL_LISTING_ID,
        title: "Bolsa",
        quantity: 1,
        unitPriceCents: 2990,
      },
    ],
  };
}

function typedSale(externalOrderId: string) {
  return {
    externalOrderId,
    buyerName: "Maria",
    orderedAt: new Date("2026-12-23T01:36:00Z"),
    marketplaceFeeCents: 0,
    items: [
      {
        supplierProductId: productId,
        title: "Bolsa",
        quantity: 1,
        unitPriceCents: 2990,
        costCents: 1790,
      },
    ],
  };
}

async function reservedUnits(): Promise<number | undefined> {
  const [product] = await database
    .select({ reserved: supplierProducts.reservedStock })
    .from(supplierProducts)
    .where(eq(supplierProducts.id, productId));
  return product?.reserved;
}

async function ordersOfTenant(tenant: string): Promise<number> {
  return database.$count(orders, eq(orders.tenantId, tenant));
}

/** A pool of its own, named in `pg_stat_activity`, so a test can see when it waits on a lock. */
function sideConnection(): { connection: Database; name: string } {
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined) {
    throw new Error("DATABASE_URL is required for the database integration tests");
  }
  const name = `duplicate-test-${randomUUID().slice(0, 8)}`;
  const connection = createDatabase(databaseUrl, { maxConnections: 1, applicationName: name });
  sideConnections.push(connection);
  return { connection, name };
}

async function waitUntilBlockedOnLock(applicationName: string): Promise<void> {
  const deadline = Date.now() + LOCK_WAIT_LIMIT_IN_MS;
  while (Date.now() < deadline) {
    const rows = await database.execute(sql`
      select 1 from pg_stat_activity
      where application_name = ${applicationName} and wait_event_type = 'Lock'
    `);
    if (rows.length > 0) {
      return;
    }
    await sleep(LOCK_WAIT_POLL_IN_MS);
  }
  throw new Error(`${applicationName} never waited on a lock`);
}

/** A promise resolved from outside (the project's TypeScript lib has no Promise.withResolvers). */
function settleLater() {
  const settlers: (() => void)[] = [];
  const promise = new Promise<void>((resolve) => {
    settlers.push(resolve);
  });
  return {
    promise,
    settle() {
      for (const settler of settlers) {
        settler();
      }
    },
  };
}

/** Locks the product row, as a supplier import does, until `release` is called. */
async function holdProduct(connection: Database): Promise<{ release: () => Promise<void> }> {
  const held = settleLater();
  const letGo = settleLater();
  const holding = connection.transaction(async (transaction) => {
    await transaction
      .select({ id: supplierProducts.id })
      .from(supplierProducts)
      .where(eq(supplierProducts.id, productId))
      .for("no key update");
    held.settle();
    await letGo.promise;
  });
  await Promise.race([held.promise, holding]);
  return {
    release: async () => {
      letGo.settle();
      await holding;
    },
  };
}

describe("a sale typed by hand that the connected store already brought", () => {
  // Regression (23/12/2026): the same sale became two orders, two parcels and two held units.
  it("is refused, pointing at the order that came from the store", async () => {
    const number = orderNumber();
    const synced = await upsertMarketplaceOrder(
      database,
      tenantId,
      shopeeStoreId,
      syncedSale(number),
    );

    const typing = recordManualOrder(database, tenantId, manualShopeeId, typedSale(number));

    await expect(typing).rejects.toMatchObject({
      code: "CONFLICT",
      userMessage: expect.stringMatching(CAME_FROM_STORE),
      details: { existingOrderId: synced.orderId },
    });
  });

  it("writes no order, parcel or stock move when it is refused", async () => {
    const number = orderNumber();
    await upsertMarketplaceOrder(database, tenantId, shopeeStoreId, syncedSale(number));
    const before = { orders: await ordersOfTenant(tenantId), reserved: await reservedUnits() };

    await expect(
      recordManualOrder(database, tenantId, manualShopeeId, typedSale(number)),
    ).rejects.toThrow(CAME_FROM_STORE);

    expect({ orders: await ordersOfTenant(tenantId), reserved: await reservedUnits() }).toEqual(
      before,
    );
    expect(await database.$count(orderShipments, eq(orderShipments.tenantId, tenantId))).toBe(0);
  });

  it.each([
    ["spaces around it", (number: string) => `  ${number} `],
    ["lower case letters", (number: string) => number.toLowerCase()],
    ["a leading #", (number: string) => `#${number}`],
    ["a leading # and a space", (number: string) => `# ${number}`],
  ])("is refused when the number is typed with %s", async (_case, written) => {
    const number = orderNumber();
    await upsertMarketplaceOrder(database, tenantId, shopeeStoreId, syncedSale(number));

    await expect(
      recordManualOrder(database, tenantId, manualShopeeId, typedSale(written(number))),
    ).rejects.toThrow(CAME_FROM_STORE);
  });

  it("is refused when the store that brought it was disconnected since", async () => {
    const closedStoreId = await connectShopee(tenantId);
    const number = orderNumber();
    await upsertMarketplaceOrder(database, tenantId, closedStoreId, syncedSale(number));
    await database
      .update(storeConnections)
      .set({ status: "disconnected" })
      .where(eq(storeConnections.id, closedStoreId));

    await expect(
      recordManualOrder(database, tenantId, manualShopeeId, typedSale(number)),
    ).rejects.toThrow(CAME_FROM_STORE);
  });

  it(
    "is refused when the store's sale is still being written",
    async () => {
      const number = orderNumber();
      const { connection: importer } = sideConnection();
      const { connection: syncConnection, name: syncName } = sideConnection();
      const { connection: typingConnection, name: typingName } = sideConnection();
      const product = await holdProduct(importer);

      // The order is inserted but not committed: it waits for the product to hold its stock.
      const sync = upsertMarketplaceOrder(
        syncConnection,
        tenantId,
        shopeeStoreId,
        syncedSale(number),
      );
      await waitUntilBlockedOnLock(syncName);
      const typing = recordManualOrder(
        typingConnection,
        tenantId,
        manualShopeeId,
        typedSale(number),
      );
      const outcomes = Promise.allSettled([sync, typing]);
      await waitUntilBlockedOnLock(typingName);
      await product.release();

      expect(await outcomes).toMatchObject([
        { status: "fulfilled", value: { status: "created" } },
        { status: "rejected", reason: { userMessage: expect.stringMatching(CAME_FROM_STORE) } },
      ]);
    },
    LOCK_TEST_TIMEOUT_IN_MS,
  );
});

describe("a sale typed by hand with a number that is free", () => {
  it("is recorded when only another marketplace has the number", async () => {
    const number = orderNumber();
    await upsertMarketplaceOrder(database, tenantId, shopeeStoreId, syncedSale(number));
    const manualTikTokId = await ensureManualStore(database, tenantId, "tiktok_shop");

    const typing = recordManualOrder(database, tenantId, manualTikTokId, typedSale(number));

    await expect(typing).resolves.toMatchObject({ status: "created" });
  });

  it("is recorded when only another reseller has the number", async () => {
    const number = orderNumber();
    const otherStoreId = await connectShopee(otherTenantId);
    await upsertMarketplaceOrder(database, otherTenantId, otherStoreId, syncedSale(number));

    const typing = recordManualOrder(database, tenantId, manualShopeeId, typedSale(number));

    await expect(typing).resolves.toMatchObject({ status: "created" });
  });
});

describe("a sale typed by hand twice", () => {
  it("is refused the second time, pointing at the first one", async () => {
    const number = orderNumber();
    const first = await recordManualOrder(
      database,
      tenantId,
      manualShopeeId,
      typedSale(`# ${number.toLowerCase()}`),
    );

    const again = recordManualOrder(database, tenantId, manualShopeeId, typedSale(number));

    await expect(again).rejects.toMatchObject({
      code: "CONFLICT",
      userMessage: expect.stringMatching(/Já existe uma venda com o número/),
      details: { existingOrderId: first.orderId },
    });
  });
});
