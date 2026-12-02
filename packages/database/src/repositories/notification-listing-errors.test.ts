import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenants,
  testStoreInput,
} from "../testing/fixtures.ts";
import { createListingWithTargets, markTargetFailed } from "./listings.ts";
import { groupListingErrors, type ListingErrorRow } from "./notification-listing-errors.ts";
import { listNotificationEvents } from "./notifications.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let tenantId = "";
const cleanups: (() => Promise<void>)[] = [];
const BATCH_SIZE = 12;

async function refusedTarget(storeId: string, title: string, reason: string) {
  const product = await createTestSupplierProduct(database, {
    sku: `REFUSED-${randomUUID()}`,
    title,
    costCents: 1000,
    suggestedPriceCents: 2500,
  });
  cleanups.push(product.cleanup);
  const created = await createListingWithTargets(
    database,
    tenantId,
    { supplierProductId: product.productId, title, description: "Descrição", priceCents: 3990 },
    [storeId],
  );
  const [targetId] = created.targetIds;
  if (targetId === undefined) {
    throw new Error("target not created");
  }
  await markTargetFailed(database, targetId, reason, { final: true });
}

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  [tenantId = ""] = tenants.ids;
});

afterAll(async () => {
  await tenants.cleanup();
  await Promise.all(cleanups.map(async (cleanup) => cleanup()));
  await database.$client.end();
});

describe("refused publications in the bell", () => {
  it("shows every refusal of a bulk publish as one entry that counts them all", async () => {
    const batchStore = await upsertStoreConnection(
      database,
      testStoreInput(tenantId, `batch-${randomUUID()}`),
    );
    const singleStore = await upsertStoreConnection(
      database,
      testStoreInput(tenantId, `single-${randomUUID()}`),
    );
    for (let index = 0; index < BATCH_SIZE; index++) {
      const reason = index < 8 ? "Foto menor que 500 px" : "Categoria inválida";
      await refusedTarget(batchStore.id, `Vestido ${index}`, reason);
    }
    await refusedTarget(singleStore.id, "Bolsa de palha", "Categoria inválida");

    const { events } = await listNotificationEvents(database, {
      tenantId,
      userId: `reader-${randomUUID()}`,
      reviewableSince: new Date(),
    });

    const refusals = events.filter((event) => event.kind === "listing_error");
    expect(refusals).toHaveLength(2);
    expect(refusals).toContainEqual(
      expect.objectContaining({
        entityId: batchStore.id,
        listingTitle: `${BATCH_SIZE} produtos em ${batchStore.shopName}`,
        errorReason: expect.stringContaining("Foto menor que 500 px (8)"),
      }),
    );
    expect(refusals).toContainEqual(
      expect.objectContaining({
        listingTitle: "Bolsa de palha",
        errorReason: "Categoria inválida",
      }),
    );
  });
});

function row(overrides: Partial<ListingErrorRow>): ListingErrorRow {
  return {
    targetId: randomUUID(),
    storeConnectionId: "store-1",
    shopName: "Loja Azul",
    at: new Date("2026-12-01T03:00:00Z"),
    title: "Vestido",
    errorReason: null,
    storeErrorCount: 1,
    ...overrides,
  };
}

describe("groupListingErrors", () => {
  it("says the marketplace gave no reason when none of the store's refusals has one", () => {
    const [event] = groupListingErrors(
      [row({ storeErrorCount: 2 }), row({ storeErrorCount: 2 })],
      10,
    );

    expect(event?.errorReason).toContain("O marketplace não disse o motivo.");
  });

  it("puts the store with the newest refusal first and keeps to the limit", () => {
    const older = row({ storeConnectionId: "store-old", at: new Date("2026-12-01T01:00:00Z") });
    const newer = row({ storeConnectionId: "store-new", at: new Date("2026-12-01T05:00:00Z") });

    const events = groupListingErrors([older, newer], 1);

    expect(events.map((event) => event.entityId)).toEqual([newer.targetId]);
  });
});
