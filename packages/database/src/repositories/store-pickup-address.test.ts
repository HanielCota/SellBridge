import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { storeSuppliers } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenantPair,
  createTestTenants,
  testStoreInput,
} from "../testing/fixtures.ts";
import {
  findPickupAddressCheckTarget,
  findPickupAddressStoresForBell,
  findSupplierPickupAddress,
  listPickupAddressChecks,
  listPickupAddressStoresOfSupplier,
  nextPickupAddressCheck,
  type PickupAddressLastCheck,
  recordPickupAddressCheck,
  withPickupAddressCheckTarget,
} from "./store-pickup-address.ts";
import { upsertStoreConnection } from "./stores.ts";

const before = new Date("2026-12-01T10:00:00Z");
const now = new Date("2026-12-09T10:00:00Z");

function lastCheck(overrides: Partial<PickupAddressLastCheck>): PickupAddressLastCheck {
  return {
    result: "ready",
    supplierId: "supplier-1",
    checkedAt: before,
    appliedAt: before,
    ...overrides,
  };
}

function record(overrides: Partial<Parameters<typeof nextPickupAddressCheck>[1]>) {
  return {
    storeConnectionId: "store-1",
    result: "ready" as const,
    supplierId: "supplier-1",
    now,
    applied: false,
    ...overrides,
  };
}

describe("nextPickupAddressCheck", () => {
  it("keeps the last verdict when the marketplace does not answer for the same supplier", () => {
    const next = nextPickupAddressCheck(lastCheck({}), record({ result: "unavailable" }));

    expect(next).toEqual({ ...lastCheck({}), checkedAt: now });
  });

  it("drops the last verdict when the marketplace does not answer for a new supplier", () => {
    const next = nextPickupAddressCheck(
      lastCheck({}),
      record({ result: "unavailable", supplierId: "supplier-2" }),
    );

    expect(next).toEqual({
      result: "unavailable",
      supplierId: "supplier-2",
      checkedAt: now,
      appliedAt: null,
    });
  });

  it("dates the change when SellBridge made it", () => {
    const next = nextPickupAddressCheck(null, record({ applied: true }));

    expect(next.appliedAt).toEqual(now);
  });

  it("keeps the change date while the same supplier stays ready", () => {
    const next = nextPickupAddressCheck(lastCheck({}), record({}));

    expect(next.appliedAt).toEqual(before);
  });

  it("forgets the change date once the address is no longer the supplier's", () => {
    const next = nextPickupAddressCheck(lastCheck({}), record({ result: "missing" }));

    expect(next.appliedAt).toBeNull();
  });
});

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let supplier: Awaited<ReturnType<typeof createTestSupplierProduct>>;

const WAREHOUSE = {
  cep: "30130110",
  street: "Avenida Afonso Pena",
  number: "1500",
  complement: "Galpão 2",
  neighborhood: "Centro",
  city: "Belo Horizonte",
  state: "MG",
};

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  supplier = await createTestSupplierProduct(database, {
    sku: `PICKUP-${randomUUID()}`,
    title: "Fone",
    costCents: 1000,
    suggestedPriceCents: 2500,
  });
  // Only the address matters here; the rest of the NF-e profile is left out on purpose.
  await database.execute(
    sql`update suppliers set fiscal_profile = ${JSON.stringify({ address: WAREHOUSE })}::jsonb
      where id = ${supplier.supplierId}`,
  );
});

afterAll(async () => {
  await tenants.cleanup();
  await supplier.cleanup();
});

async function createStore(
  marketplace: "mock" | "shopee" | "mercado_livre" = "mock",
  tenantId: string = tenants.tenantA,
) {
  const store = await upsertStoreConnection(database, {
    ...testStoreInput(tenantId, `pickup-${randomUUID()}`),
    marketplace,
  });
  await database
    .insert(storeSuppliers)
    .values({ storeConnectionId: store.id, supplierId: supplier.supplierId });
  return store.id;
}

describe("pickup address checks", () => {
  it("holds the store row lock while the marketplace check uses its supplier list", async () => {
    const storeId = await createStore();
    const checked = await withPickupAddressCheckTarget(
      database,
      storeId,
      tenants.tenantA,
      async (_transaction, target) => {
        await expect(
          database.execute(
            sql`select id from store_connections where id = ${storeId} for update nowait`,
          ),
        ).rejects.toMatchObject({ cause: { code: "55P03" } });
        return target.suppliers.map(({ id }) => id);
      },
    );
    expect(checked).toEqual([supplier.supplierId]);
  });

  it("finds the store with its supplier's address, only for its own tenant", async () => {
    const storeId = await createStore();

    const own = await findPickupAddressCheckTarget(database, storeId, tenants.tenantA);
    const other = await findPickupAddressCheckTarget(database, storeId, tenants.tenantB);

    expect(own?.suppliers).toEqual([
      { id: supplier.supplierId, name: expect.any(String), address: WAREHOUSE },
    ]);
    expect(other).toBeNull();
  });

  it("hides a previous supplier's address while the replacement check is pending", async () => {
    const storeId = await createStore();
    await recordPickupAddressCheck(database, {
      storeConnectionId: storeId,
      result: "ready",
      supplierId: supplier.supplierId,
      now,
      applied: true,
    });
    await database.delete(storeSuppliers).where(eq(storeSuppliers.storeConnectionId, storeId));
    const checks = await listPickupAddressChecks(database, tenants.tenantA);
    expect(checks.has(storeId)).toBe(false);
  });

  it("lists the saved verdict with the supplier's address for the stores page", async () => {
    const storeId = await createStore();

    await recordPickupAddressCheck(database, {
      storeConnectionId: storeId,
      result: "ready",
      supplierId: supplier.supplierId,
      now,
      applied: true,
    });
    const checks = await listPickupAddressChecks(database, tenants.tenantA);

    expect(checks.get(storeId)).toEqual({
      result: "ready",
      checkedAt: now,
      appliedAt: now,
      supplierName: expect.any(String),
      supplierAddress: WAREHOUSE,
    });
  });

  it("finds the Shopee stores that sell a supplier, to check them again when it moves", async () => {
    const shopeeStore = await createStore("shopee");
    const mockStore = await createStore();

    const stores = await listPickupAddressStoresOfSupplier(database, supplier.supplierId);
    const address = await findSupplierPickupAddress(database, supplier.supplierId);

    expect(stores).toContainEqual({ id: shopeeStore, tenantId: tenants.tenantA });
    expect(stores.map(({ id }) => id)).not.toContain(mockStore);
    expect(address).toEqual(WAREHOUSE);
  });

  it("rings the bell for a store that lacks its supplier's address, until it is ready", async () => {
    const storeId = await createStore("shopee");
    const mercadoLivreStore = await createStore("mercado_livre");
    const check = { storeConnectionId: storeId, supplierId: supplier.supplierId, applied: false };

    await recordPickupAddressCheck(database, { ...check, result: "missing", now });
    await recordPickupAddressCheck(database, {
      ...check,
      storeConnectionId: mercadoLivreStore,
      result: "missing",
      now,
    });
    const missing = await findPickupAddressStoresForBell(database, tenants.tenantA, 50);
    await recordPickupAddressCheck(database, { ...check, result: "ready", now });
    const ready = await findPickupAddressStoresForBell(database, tenants.tenantA, 50);

    expect(missing).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ storeConnectionId: storeId, marketplace: "shopee" }),
        expect.objectContaining({
          storeConnectionId: mercadoLivreStore,
          marketplace: "mercado_livre",
        }),
      ]),
    );
    expect(ready.map((store) => store.storeConnectionId)).not.toContain(storeId);
  });

  it("rings the bell for the most recent checks first when there are more than it shows", async () => {
    // A tenant of its own: other tests leave stores waiting on the address in tenant A.
    const tenant = await createTestTenants(database, 1);
    onTestFinished(tenant.cleanup);
    const [tenantId] = tenant.ids;
    if (tenantId === undefined) throw new Error("test tenant was not created");
    const olderStore = await createStore("shopee", tenantId);
    const newerStore = await createStore("shopee", tenantId);
    const check = { supplierId: supplier.supplierId, applied: false, result: "missing" as const };
    await recordPickupAddressCheck(database, {
      ...check,
      storeConnectionId: olderStore,
      now: before,
    });
    await recordPickupAddressCheck(database, { ...check, storeConnectionId: newerStore, now });

    const shown = await findPickupAddressStoresForBell(database, tenantId, 1);

    expect(shown.map((store) => store.storeConnectionId)).toEqual([newerStore]);
  });
});
