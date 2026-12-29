import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, type Database, type Transaction } from "../client.ts";
import { orderItems, storeConnections, supplierProducts } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenants,
  grantTestPlan,
  testStoreInput,
} from "../testing/fixtures.ts";
import { lockBillingTenant } from "./billing.ts";
import { createListingWithTargets, markTargetPublished } from "./listings.ts";
import { type IncomingOrder, upsertMarketplaceOrder } from "./orders.ts";
import { reserveShortItems } from "./stock-reservations.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
const sideConnections: Database[] = [];
const cleanups: (() => Promise<void>)[] = [];
let tenantId: string;
let storeId: string;

const LOCK_WAIT_POLL_IN_MS = 50;
const LOCK_WAIT_LIMIT_IN_MS = 5000;
/** Longer than the lock limit set after an API event is written (3 s). */
const LONG_STOCK_HOLD_IN_MS = 3500;
const LOCK_TEST_TIMEOUT_IN_MS = 20_000;

/** A pool of its own, named in `pg_stat_activity`, so a test can see when it waits on a lock. */
function sideConnection(): { connection: Database; name: string } {
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined) {
    throw new Error("DATABASE_URL is required for the database integration tests");
  }
  const name = `lock-test-${randomUUID().slice(0, 8)}`;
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

type TransactionStep = (transaction: Transaction) => Promise<void>;

/** A promise resolved from outside (the project's TypeScript lib has no Promise.withResolvers). */
function settleLater<Value>() {
  const settlers: ((value: Value) => void)[] = [];
  const promise = new Promise<Value>((resolve) => {
    settlers.push(resolve);
  });
  return {
    promise,
    settle(value: Value) {
      for (const settler of settlers) {
        settler(value);
      }
    },
  };
}

/**
 * Runs `first` in a transaction that stays open, holding its locks, until `finish` runs a last
 * step in it and commits.
 */
function openTransaction(connection: Database, first: TransactionStep) {
  const ready = settleLater<undefined>();
  const last = settleLater<TransactionStep>();
  const done = connection.transaction(async (transaction) => {
    await first(transaction);
    ready.settle(undefined);
    const step = await last.promise;
    await step(transaction);
  });
  return {
    ready: Promise.race([ready.promise, done]),
    finish(step: TransactionStep = async () => {}) {
      last.settle(step);
      return done;
    },
  };
}

async function publishedProduct(stock: number) {
  const sku = `LOCK-${randomUUID().slice(0, 8)}`;
  const catalog = await createTestSupplierProduct(database, {
    sku,
    title: `Produto ${sku}`,
    costCents: 1500,
    suggestedPriceCents: 3990,
    stock,
  });
  cleanups.push(catalog.cleanup);
  const listing = await createListingWithTargets(
    database,
    tenantId,
    {
      supplierProductId: catalog.productId,
      title: sku,
      description: "Descrição",
      priceCents: 3990,
    },
    [storeId],
  );
  const [targetId] = listing.targetIds;
  if (targetId === undefined) {
    throw new Error("listing target not created");
  }
  const externalListingId = `EXT-${sku}`;
  await markTargetPublished(database, targetId, {
    externalId: externalListingId,
    externalUrl: null,
  });
  return { productId: catalog.productId, sku, externalListingId };
}

function paidOrder(product: { sku: string; externalListingId: string }): IncomingOrder {
  return {
    externalOrderId: `ORD-${randomUUID()}`,
    status: "paid",
    totalCents: 3990,
    marketplaceFeeCents: 500,
    buyerName: "Comprador",
    orderedAt: new Date("2026-10-01T12:00:00Z"),
    items: [
      {
        externalListingId: product.externalListingId,
        title: product.sku,
        quantity: 1,
        unitPriceCents: 3990,
      },
    ],
  };
}

beforeAll(async () => {
  const tenants = await createTestTenants(database, 1);
  cleanups.push(tenants.cleanup);
  const [id] = tenants.ids;
  if (id === undefined) {
    throw new Error("tenant not created");
  }
  tenantId = id;
  await grantTestPlan(database, tenantId, "start");
  const store = await upsertStoreConnection(database, testStoreInput(tenantId, `lock-${id}`));
  storeId = store.id;
});

afterAll(async () => {
  // The tenant goes first: its listings keep the products from being deleted.
  for (const cleanup of cleanups) {
    await cleanup();
  }
  await Promise.all(sideConnections.map(async (connection) => connection.$client.end()));
  await database.$client.end();
});

describe("lock waits while recording a sale", () => {
  // Regression (production audit 01/12, item 14): the 3 s lock limit set when the API event was
  // written also covered the stock moves after it, so a supplier import holding the product
  // rows for longer made the sale fail.
  it(
    "records a paid sale whose stock is held by another write for longer than 3 seconds",
    async () => {
      const product = await publishedProduct(5);
      const { connection: importer } = sideConnection();
      const importLike = openTransaction(importer, async (transaction) => {
        await transaction
          .select({ id: supplierProducts.id })
          .from(supplierProducts)
          .where(eq(supplierProducts.id, product.productId))
          .for("no key update");
      });
      await importLike.ready;

      const sale = upsertMarketplaceOrder(database, tenantId, storeId, paidOrder(product));
      await sleep(LONG_STOCK_HOLD_IN_MS);
      await importLike.finish();
      const result = await sale;

      expect(result.stockMoves).toBe(1);
    },
    LOCK_TEST_TIMEOUT_IN_MS,
  );
});

describe("lock order between writes", () => {
  // Regression (production audit 01/12, item 14): a publication locked the store for update and
  // then the billing tenant, while a sale holds the billing tenant and then references the
  // store; each waited on the other and the database aborted one of them.
  it(
    "lets a sale reference a store while a publication on it waits for the billing tenant",
    async () => {
      const catalog = await createTestSupplierProduct(database, {
        sku: `LOCK-PUB-${randomUUID().slice(0, 8)}`,
        title: "Publicação",
        costCents: 1000,
        suggestedPriceCents: 2500,
      });
      cleanups.push(catalog.cleanup);
      const { connection: saleConnection } = sideConnection();
      const { connection: publisher, name: publisherName } = sideConnection();
      const saleLike = openTransaction(saleConnection, async (transaction) => {
        await lockBillingTenant(transaction, tenantId);
      });
      await saleLike.ready;

      const publication = createListingWithTargets(
        publisher,
        tenantId,
        {
          supplierProductId: catalog.productId,
          title: "Publicação",
          description: "",
          priceCents: 2500,
          billing: { transition: null, pastDueGraceDays: 5 },
        },
        [storeId],
      );
      await waitUntilBlockedOnLock(publisherName);
      // The key-share lock a new order row takes on its store through the foreign key.
      await saleLike.finish(async (transaction) => {
        await transaction
          .select({ id: storeConnections.id })
          .from(storeConnections)
          .where(eq(storeConnections.id, storeId))
          .for("key share");
      });

      await expect(publication).resolves.toMatchObject({ targetIds: [expect.any(String)] });
    },
    LOCK_TEST_TIMEOUT_IN_MS,
  );

  // Regression (production audit 01/12, item 14): restocking took products in shortage order
  // while sales take them in product order, so the two could each hold the product the other
  // needed next.
  it(
    "restocks short items without deadlocking a sale that takes products in id order",
    async () => {
      const products = [await publishedProduct(0), await publishedProduct(0)].toSorted(
        (left, right) => left.productId.localeCompare(right.productId),
      );
      const [lowProduct, highProduct] = products;
      if (lowProduct === undefined || highProduct === undefined) {
        throw new Error("products not created");
      }
      // The higher id runs short first, so shortage order is the reverse of product order.
      await upsertMarketplaceOrder(database, tenantId, storeId, paidOrder(highProduct));
      await sleep(LOCK_WAIT_POLL_IN_MS);
      await upsertMarketplaceOrder(database, tenantId, storeId, paidOrder(lowProduct));
      const productIds = [lowProduct.productId, highProduct.productId];
      await database
        .update(supplierProducts)
        .set({ stock: 5 })
        .where(inArray(supplierProducts.id, productIds));
      const { connection: saleConnection } = sideConnection();
      const { connection: restocker, name: restockerName } = sideConnection();
      const saleLike = openTransaction(saleConnection, async (transaction) => {
        await transaction
          .select({ id: supplierProducts.id })
          .from(supplierProducts)
          .where(eq(supplierProducts.id, lowProduct.productId))
          .for("no key update");
      });
      await saleLike.ready;

      const restock = reserveShortItems(restocker, productIds);
      await waitUntilBlockedOnLock(restockerName);
      await saleLike.finish(async (transaction) => {
        await transaction
          .select({ id: supplierProducts.id })
          .from(supplierProducts)
          .where(eq(supplierProducts.id, highProduct.productId))
          .for("no key update");
      });

      await expect(restock).resolves.toBe(2);
      const states = await database
        .select({ state: orderItems.stockState })
        .from(orderItems)
        .where(inArray(orderItems.supplierProductId, productIds));
      expect(states.map(({ state }) => state)).toEqual(["reserved", "reserved"]);
    },
    LOCK_TEST_TIMEOUT_IN_MS,
  );
});
