import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import type { MarketplaceOrder } from "@sellbridge/marketplaces";
import { DEFAULT_FEE_SCHEDULE } from "@sellbridge/shared/fee-model";
import { logger } from "@sellbridge/shared/logger";
import { notificationContentSchema } from "@sellbridge/shared/notification-content";
import { createTestUsers } from "@sellbridge/database/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPublishedTestTarget,
  createTestProduct,
  createTestStore,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import { saveMarketplaceOrder } from "./order-intake.ts";
import { createSaleLossCheck } from "./sale-loss-check.ts";

const environment = createWorkerTestEnvironment();
const { database, cipher } = environment;

let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let product: Awaited<ReturnType<typeof createTestProduct>>;
let store: Awaited<ReturnType<typeof createTestStore>>;
let reseller: Awaited<ReturnType<typeof createTestUsers>>;
let targetId = "";
let externalListingId = "";

const requestStockSync = vi.fn<() => Promise<void>>(async () => undefined);
const dependencies = {
  database,
  cipher,
  requestStockSync: async () => undefined,
  requestAutoForward: async () => undefined,
  checkSaleLoss: createSaleLossCheck({
    database,
    schedule: DEFAULT_FEE_SCHEDULE,
    readResellerPricing: async () => (_supplierId, costCents) => costCents,
    requestStockSync,
  }),
};

/** One unit at the listing's R$ 49,90, costing R$ 20,00: it loses money over R$ 29,90 of fees. */
function sale(overrides: Partial<MarketplaceOrder> = {}): MarketplaceOrder {
  return {
    externalOrderId: `SL-${randomUUID()}`,
    status: "paid",
    totalCents: 4_990,
    totalIsEstimate: false,
    marketplaceFeeCents: 3_200,
    buyerName: "Comprador",
    orderedAt: new Date(),
    items: [{ externalListingId, title: "Fone", quantity: 1, unitPriceCents: 4_990 }],
    ...overrides,
  };
}

async function receive(order: MarketplaceOrder): Promise<void> {
  await saveMarketplaceOrder(dependencies, store, order, { storeConnectionId: store.id });
}

async function sellOn(marketplace: "shopee" | "tiktok_shop"): Promise<void> {
  await database
    .update(schema.storeConnections)
    .set({ marketplace })
    .where(eq(schema.storeConnections.id, store.id));
}

async function targetState() {
  const [row] = await database
    .select({
      status: schema.listingTargets.status,
      pauseReason: schema.listingTargets.pauseReason,
    })
    .from(schema.listingTargets)
    .where(eq(schema.listingTargets.id, targetId));
  return row;
}

async function feeNotices() {
  return database
    .select({ content: schema.notificationDeliveries.content })
    .from(schema.notificationDeliveries)
    .where(
      and(
        eq(schema.notificationDeliveries.tenantId, tenants.first),
        eq(schema.notificationDeliveries.event, "marketplace_fee_raised"),
      ),
    );
}

const ON_SALE = { status: "published", pauseReason: null };
const PAUSED_AT_LOSS = { status: "paused", pauseReason: "price_below_floor" };

beforeAll(async () => {
  tenants = await createTestTenants(database, 1);
  product = await createTestProduct(database, { sku: "SALE-LOSS", title: "Fone", stock: 50 });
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
  vi.restoreAllMocks();
  requestStockSync.mockClear();
  await database
    .delete(schema.notificationDeliveries)
    .where(eq(schema.notificationDeliveries.tenantId, tenants.first));
  store = await createTestStore(environment, tenants.first);
  await sellOn("shopee");
  externalListingId = `SL-${randomUUID()}`;
  targetId = await createPublishedTestTarget(database, {
    tenantId: tenants.first,
    productId: product.productId,
    storeId: store.id,
    title: "Fone",
    externalId: externalListingId,
  });
});

afterAll(async () => {
  await tenants.cleanup();
  await reseller.cleanup();
  await product.cleanup();
  await database.$client.end();
});

describe("Shopee sale loss check", () => {
  it("pauses the listing whose sale lost money and tells the reseller the real numbers", async () => {
    await receive(sale());

    const [notice] = await database
      .select({ content: schema.notificationDeliveries.content })
      .from(schema.notificationDeliveries)
      .where(
        and(
          eq(schema.notificationDeliveries.tenantId, tenants.first),
          eq(schema.notificationDeliveries.event, "listing_loss_paused"),
        ),
      )
      .limit(1);
    const content = notificationContentSchema.parse(notice?.content);
    expect(await targetState()).toEqual(PAUSED_AT_LOSS);
    expect(requestStockSync).toHaveBeenCalledOnce();
    expect(content.paragraphs.join(" ").replaceAll("\u00a0", " ")).toContain(
      "Numa venda de R$ 49,90, a Shopee cobrou R$ 32,00 de taxas e o produto custa R$ 20,00: faltaram R$ 2,10.",
    );
  });

  it("keeps the listing whose sale paid the fees and the cost", async () => {
    await receive(sale({ marketplaceFeeCents: 2_990 }));

    expect(await targetState()).toEqual(ON_SALE);
    expect(requestStockSync).not.toHaveBeenCalled();
  });

  it("leaves out the affiliates' commission, which the seller chose to pay", async () => {
    await receive(sale({ marketplaceFeeCents: 3_200, affiliateFeeCents: 500 }));

    expect(await targetState()).toEqual(ON_SALE);
  });

  it("reads the fee per unit when the buyer takes more than one", async () => {
    const items = [{ externalListingId, title: "Fone", quantity: 2, unitPriceCents: 4_990 }];

    await receive(sale({ items, totalCents: 9_980, marketplaceFeeCents: 5_000 }));

    expect(await targetState()).toEqual(ON_SALE);
  });

  it.each([
    ["the escrow was not read", { totalIsEstimate: true }],
    ["the fee is not known yet", { marketplaceFeeCents: undefined }],
    ["a coupon took part of the price", { totalCents: 4_000 }],
    ["the sale was cancelled", { status: "cancelled" as const }],
  ])("does not judge the price when %s", async (_case, overrides) => {
    await receive(sale(overrides));

    expect(await targetState()).toEqual(ON_SALE);
  });

  it("does not judge a price changed since the sale", async () => {
    const items = [{ externalListingId, title: "Fone", quantity: 1, unitPriceCents: 3_990 }];

    await receive(sale({ items, totalCents: 3_990 }));

    expect(await targetState()).toEqual(ON_SALE);
  });

  it("leaves other marketplaces to their own check", async () => {
    await sellOn("tiktok_shop");

    await receive(sale());

    expect(await targetState()).toEqual(ON_SALE);
  });

  it("tells the team when the fee table did not foresee the loss", async () => {
    const warn = vi.spyOn(logger, "warn");

    await receive(sale());

    expect(warn).toHaveBeenCalledWith(
      "shopee.fee_table_outdated",
      expect.objectContaining({ problemKey: "shopee-fee-table" }),
    );
  });

  // The table charges R$ 14,48 on a R$ 49,90 sale: 20% + R$ 4,50.
  it("tells the reseller once that Shopee charges more, however many sales show it", async () => {
    const warn = vi.spyOn(logger, "warn");

    await receive(sale({ marketplaceFeeCents: 1_748 }));
    await receive(sale({ marketplaceFeeCents: 1_748 }));

    const notices = await feeNotices();
    expect(notices).toHaveLength(1);
    expect(notificationContentSchema.parse(notices[0]?.content).subject).toBe(
      "A tarifa da Shopee subiu",
    );
    expect(await targetState()).toEqual(ON_SALE);
    expect(warn.mock.calls.filter(([event]) => event === "shopee.fee_table_outdated")).toHaveLength(
      1,
    );
  });

  it.each([
    ["the fee is the table's", { marketplaceFeeCents: 1_448 }],
    ["the difference is cents", { marketplaceFeeCents: 1_498 }],
    [
      "the rest is the affiliates' commission",
      { marketplaceFeeCents: 1_948, affiliateFeeCents: 500 },
    ],
    [
      "the sale is an old one the sync brought in",
      { marketplaceFeeCents: 1_748, orderedAt: new Date(Date.now() - 3 * 86_400_000) },
    ],
    ["the sale lost money, which has its own notice", { marketplaceFeeCents: 3_200 }],
  ])("tells nothing of a raised fee when %s", async (_case, overrides) => {
    await receive(sale(overrides));

    expect(await feeNotices()).toEqual([]);
  });

  it("keeps the sale when the check itself fails", async () => {
    vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const order = sale();
    const failing = { ...dependencies, checkSaleLoss: async () => Promise.reject(new Error("x")) };

    const saved = await saveMarketplaceOrder(failing, store, order, {
      storeConnectionId: store.id,
    });

    expect(saved?.orderStatus).toBe("paid");
  });
});
