import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import { createTestUsers } from "@sellbridge/database/testing";
import type { MercadoLivreRatesReader, MercadoLivreRatesReading } from "@sellbridge/marketplaces";
import { DEFAULT_FEE_SCHEDULE } from "@sellbridge/shared/fee-model";
import { mercadoLivreShippingBands } from "@sellbridge/shared/mercado-livre-shipping";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPublishedTestTarget,
  createTestProduct,
  createTestStore,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import { createMarketplaceFeeCheckProcessor } from "./marketplace-fee-check.ts";

const environment = createWorkerTestEnvironment();
const { database } = environment;
const NOW = new Date("2027-01-02T07:00:00.000Z");

let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let product: Awaited<ReturnType<typeof createTestProduct>>;
let reseller: Awaited<ReturnType<typeof createTestUsers>>;
let targetId = "";

const readRates = vi.fn<MercadoLivreRatesReader>();
const requestStockSync = vi.fn<() => Promise<void>>(async () => undefined);

/** Mercado Livre's answer at a commission; the listing sells at R$ 49,90 and costs R$ 20,00. */
function reading(
  commissionBasisPoints: number,
  overrides: Partial<MercadoLivreRatesReading> = {},
): MercadoLivreRatesReading {
  return {
    rates: { commissionBasisPoints, shippingBands: mercadoLivreShippingBands(500) },
    liveCommission: true,
    liveShipping: true,
    readAt: NOW.toISOString(),
    mercadoEnviosOff: false,
    incomplete: false,
    ...overrides,
  };
}

/** Only this file's reseller gets an answer: the check walks every listing in the database. */
function mercadoLivreAnswers(answer: MercadoLivreRatesReading | null): void {
  readRates.mockImplementation(async (tenantId) => (tenantId === tenants.first ? answer : null));
}

function processorWith(options: { stopSignal?: AbortSignal } = {}) {
  return createMarketplaceFeeCheckProcessor({
    database,
    schedule: DEFAULT_FEE_SCHEDULE,
    readRates,
    readResellerPricing: async () => (_supplierId, costCents) => costCents,
    requestStockSync,
    now: () => NOW,
    ...options,
  });
}

async function publishOn(marketplace: "mercado_livre" | "shopee" | "tiktok_shop"): Promise<string> {
  const store = await createTestStore(environment, tenants.first);
  await database
    .update(schema.storeConnections)
    .set({ marketplace })
    .where(eq(schema.storeConnections.id, store.id));
  return createPublishedTestTarget(database, {
    tenantId: tenants.first,
    productId: product.productId,
    storeId: store.id,
    title: "Fone",
    externalId: `FEE-${store.id}`,
  });
}

/** R$ 21,00 for a product that costs R$ 20,00: no marketplace's fee fits in between. */
async function sellBelowTheFees(id: string): Promise<void> {
  const [target] = await database
    .select({ listingId: schema.listingTargets.listingId })
    .from(schema.listingTargets)
    .where(eq(schema.listingTargets.id, id));
  await database
    .update(schema.listings)
    .set({ priceCents: 2_100 })
    .where(eq(schema.listings.id, target?.listingId ?? ""));
}

async function targetState(id = targetId) {
  const [row] = await database
    .select({
      status: schema.listingTargets.status,
      pauseReason: schema.listingTargets.pauseReason,
    })
    .from(schema.listingTargets)
    .where(and(eq(schema.listingTargets.id, id)));
  return row;
}

/** The bell's copies of the fee notice the reseller has, oldest first. */
async function feeNotices() {
  return database
    .select({ dedupeKey: schema.notificationDeliveries.dedupeKey })
    .from(schema.notificationDeliveries)
    .where(
      and(
        eq(schema.notificationDeliveries.tenantId, tenants.first),
        eq(schema.notificationDeliveries.event, "marketplace_fee_raised"),
      ),
    );
}

/** Mercado Livre now charges 14%; the last check read the commission given. */
function risenFrom(previousBasisPoints: number) {
  const { rates } = reading(previousBasisPoints);
  return reading(1_400, { previousRates: rates });
}

const ON_SALE = { status: "published", pauseReason: null };
const PAUSED_AT_LOSS = { status: "paused", pauseReason: "price_below_floor" };

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  product = await createTestProduct(database, { sku: "FEE-CHECK", title: "Fone", stock: 5 });
  reseller = await createTestUsers(database, 1);
  await database.insert(schema.member).values({
    id: randomUUID(),
    organizationId: tenants.first,
    userId: reseller.ids[0] ?? "",
    role: "owner",
    createdAt: new Date(),
  });
});

beforeEach(async () => {
  vi.clearAllMocks();
  await database.delete(schema.listings).where(eq(schema.listings.tenantId, tenants.first));
  await database
    .delete(schema.notificationDeliveries)
    .where(eq(schema.notificationDeliveries.tenantId, tenants.first));
  targetId = await publishOn("mercado_livre");
});

afterAll(async () => {
  await tenants.cleanup();
  await reseller.cleanup();
  await product.cleanup();
  await database.$client.end();
});

describe("monthly marketplace fee check", () => {
  it("pauses a listing the new Mercado Livre fee left at a loss and takes it off sale now", async () => {
    mercadoLivreAnswers(reading(6_000));

    const summary = await processorWith()();

    expect(await targetState()).toEqual(PAUSED_AT_LOSS);
    expect(summary.losing).toBe(1);
    expect(requestStockSync).toHaveBeenCalledOnce();
  });

  it("keeps a listing whose price still pays the fees", async () => {
    mercadoLivreAnswers(reading(1_200));

    await processorWith()();

    expect(await targetState()).toEqual(ON_SALE);
    expect(requestStockSync).not.toHaveBeenCalled();
  });

  it("counts the cost the reseller pays, the payment fee inside", async () => {
    mercadoLivreAnswers(reading(1_200));
    const process = createMarketplaceFeeCheckProcessor({
      database,
      schedule: DEFAULT_FEE_SCHEDULE,
      readRates,
      readResellerPricing: async () => (_supplierId, costCents) => costCents + 2_500,
      requestStockSync,
    });

    await process();

    expect(await targetState()).toEqual(PAUSED_AT_LOSS);
  });

  it.each([
    ["part of the answer is missing", reading(6_000, { incomplete: true })],
    ["the commission is only an estimate", reading(6_000, { liveCommission: false })],
    ["the shipping is only an estimate", reading(6_000, { liveShipping: false })],
    ["the store cannot be asked", null],
  ])("never pauses on a guess, when %s", async (_case, answer) => {
    mercadoLivreAnswers(answer);

    const summary = await processorWith()();

    expect(await targetState()).toEqual(ON_SALE);
    expect(summary.unanswered).toBeGreaterThanOrEqual(1);
  });

  it("asks only for answers older than the month's first day in Brazil", async () => {
    mercadoLivreAnswers(reading(1_200));

    await processorWith()();

    expect(readRates).toHaveBeenCalledWith(
      tenants.first,
      expect.objectContaining({ readSince: new Date("2027-01-01T03:00:00.000Z") }),
    );
  });

  it("prices a TikTok Shop listing on the fee table, without asking Mercado Livre", async () => {
    mercadoLivreAnswers(null);
    const tiktokTarget = await publishOn("tiktok_shop");
    await sellBelowTheFees(tiktokTarget);

    await processorWith()();

    expect(await targetState(tiktokTarget)).toEqual(PAUSED_AT_LOSS);
    expect(await targetState()).toEqual(ON_SALE);
  });

  it("leaves Shopee to its own sales, even at a price the fee table calls a loss", async () => {
    mercadoLivreAnswers(reading(1_200));
    const shopeeTarget = await publishOn("shopee");
    await sellBelowTheFees(shopeeTarget);

    await processorWith()();

    expect(await targetState(shopeeTarget)).toEqual(ON_SALE);
  });

  it("asks for the fee of the published item, not only of the product", async () => {
    mercadoLivreAnswers(reading(1_200));

    await processorWith()();

    const [, asked] = readRates.mock.calls.find(([tenantId]) => tenantId === tenants.first) ?? [];
    const [storeId = ""] = asked?.storeIds ?? [];
    expect(asked?.itemIds).toEqual({ [storeId]: `FEE-${storeId}` });
  });

  it("tells the reseller once of a raised fee, with every listing that still pays on sale", async () => {
    const secondTarget = await publishOn("mercado_livre");
    mercadoLivreAnswers(risenFrom(1_200));

    const summary = await processorWith()();
    await processorWith()();

    expect(summary.feeRaised).toBe(2);
    expect(await feeNotices()).toEqual([
      { dedupeKey: "marketplace-fee:mercado_livre:raised:2027-01" },
    ]);
    expect(await targetState()).toEqual(ON_SALE);
    expect(await targetState(secondTarget)).toEqual(ON_SALE);
  });

  it.each([
    ["stayed the same", risenFrom(1_400)],
    ["went down", risenFrom(1_600)],
    ["rose by cents", risenFrom(1_395)],
    ["was never read before", reading(1_400)],
    ["is only partly answered", { ...risenFrom(1_200), incomplete: true }],
  ])("tells nothing when the fee %s", async (_case, answer) => {
    mercadoLivreAnswers(answer);

    await processorWith()();

    expect(await feeNotices()).toEqual([]);
  });

  it("leaves a listing the raised fee put at a loss to its own notice", async () => {
    mercadoLivreAnswers(reading(6_000, { previousRates: reading(1_200).rates }));

    await processorWith()();

    expect(await targetState()).toEqual(PAUSED_AT_LOSS);
    expect(await feeNotices()).toEqual([]);
  });

  it("starts no listing once the worker is stopping", async () => {
    mercadoLivreAnswers(reading(6_000));

    const summary = await processorWith({ stopSignal: AbortSignal.abort() })();

    expect(summary).toEqual({ checked: 0, losing: 0, feeRaised: 0, unanswered: 0 });
    expect(await targetState()).toEqual(ON_SALE);
  });
});
