import { schema } from "@sellbridge/database";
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

async function publishOn(marketplace: "mercado_livre" | "shopee"): Promise<string> {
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

const ON_SALE = { status: "published", pauseReason: null };
const PAUSED_AT_LOSS = { status: "paused", pauseReason: "price_below_floor" };

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  product = await createTestProduct(database, { sku: "FEE-CHECK", title: "Fone", stock: 5 });
});

beforeEach(async () => {
  vi.clearAllMocks();
  await database.delete(schema.listings).where(eq(schema.listings.tenantId, tenants.first));
  targetId = await publishOn("mercado_livre");
});

afterAll(async () => {
  await tenants.cleanup();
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

  it("prices a Shopee listing on the fee table, without asking Mercado Livre", async () => {
    mercadoLivreAnswers(null);
    const shopeeTarget = await publishOn("shopee");
    const [target] = await database
      .select({ listingId: schema.listingTargets.listingId })
      .from(schema.listingTargets)
      .where(eq(schema.listingTargets.id, shopeeTarget));
    await database
      .update(schema.listings)
      .set({ priceCents: 2_100 })
      .where(eq(schema.listings.id, target?.listingId ?? ""));

    await processorWith()();

    expect(await targetState(shopeeTarget)).toEqual(PAUSED_AT_LOSS);
    expect(await targetState()).toEqual(ON_SALE);
  });

  it("starts no listing once the worker is stopping", async () => {
    mercadoLivreAnswers(reading(6_000));

    const summary = await processorWith({ stopSignal: AbortSignal.abort() })();

    expect(summary).toEqual({ checked: 0, losing: 0, unanswered: 0 });
    expect(await targetState()).toEqual(ON_SALE);
  });
});
