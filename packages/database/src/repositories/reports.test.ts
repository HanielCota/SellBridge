import {
  DEFAULT_FEE_SCHEDULE,
  estimatedMarketplaceFeeCents,
  estimateSale,
} from "@sellbridge/shared/fee-model";
import {
  computeOrderFinance,
  type OrderFinance,
  type OrderFinanceInput,
} from "@sellbridge/shared/finance";
import { estimatedPayerFeeCents } from "@sellbridge/shared/payer-fee";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  orderAdjustments,
  orderItems,
  orders,
  orderShipments,
  shipmentPayments,
  storeConnections,
  suppliers,
} from "../schema/index.ts";
import { standardPayerFeeSql } from "./sql/reseller-payment-fee.ts";
import { getOrderDetail } from "./order-detail.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenants,
  testAddress,
} from "../testing/fixtures.ts";
import {
  exportOrderFinancials,
  getSalesByStore,
  getSalesSummary,
  getSalesTimeseries,
  getTopProducts,
  listOrderFinancials,
  type ReportScope,
} from "./reports.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let catalog: Awaited<ReturnType<typeof createTestSupplierProduct>>;
let tenantA = "";
let tenantB = "";
let storeA1 = "";
let storeA2 = "";

// Brazil midnight of 2026-03-01 = 03:00 UTC.
const range = { from: new Date("2026-03-01T03:00:00Z"), to: new Date("2026-03-08T03:00:00Z") };

interface SeedOrder extends OrderFinanceInput {
  externalOrderId: string;
  orderedAt: string;
  paidAt?: string;
  /** When the paid sale was cancelled or returned. */
  reversedAt?: string;
  /** When the adjustments were recorded; the sale's date by default. */
  adjustedAt?: string;
  buyerName: string;
  title: string;
  unitPriceCents: number;
  /** The Mercado Livre cart the order was bought in. */
  marketplacePackId?: string;
}

const ORDERS_A1: SeedOrder[] = [
  {
    externalOrderId: "A-1",
    orderedAt: "2026-03-01T13:00:00Z",
    buyerName: "Mariana",
    title: "Vestido",
    unitPriceCents: 10_000,
    status: "delivered",
    totalCents: 10_000,
    marketplaceFeeCents: 1400,
    // The R$ 6,85 Mercado Livre charged the seller to ship it counts with the fee.
    sellerShippingCents: 685,
    items: [{ quantity: 1, knownUnitCostCents: 4000 }],
    adjustments: [{ type: "commission", amountCents: 300 }],
  },
  {
    externalOrderId: "A-2",
    // 23:30 on March 3 in Brasília (02:30 UTC on March 4): belongs to March 3.
    orderedAt: "2026-03-04T02:30:00Z",
    buyerName: "João",
    title: "Camisa",
    unitPriceCents: 5000,
    status: "shipped",
    totalCents: 10_000,
    marketplaceFeeCents: 1200,
    items: [{ quantity: 2, knownUnitCostCents: 2000 }],
    adjustments: [{ type: "refund", amountCents: 1000 }],
  },
  {
    externalOrderId: "A-3",
    orderedAt: "2026-03-05T12:00:00Z",
    buyerName: "Carla",
    title: "Bolsa",
    unitPriceCents: 8000,
    status: "returned",
    totalCents: 8000,
    marketplaceFeeCents: 1000,
    sellerShippingCents: 900,
    items: [{ quantity: 1, knownUnitCostCents: 3000 }],
    adjustments: [{ type: "return", amountCents: 8000 }],
  },
];

const ORDER_A2: SeedOrder = {
  externalOrderId: "A-4",
  orderedAt: "2026-03-06T12:00:00Z",
  buyerName: "Rafael",
  title: "Tênis",
  unitPriceCents: 20_000,
  status: "paid",
  totalCents: 20_000,
  marketplaceFeeCents: 2800,
  items: [{ quantity: 1, knownUnitCostCents: 9000 }],
  adjustments: [],
};

const OUTSIDE_RANGE: SeedOrder = {
  ...ORDER_A2,
  externalOrderId: "A-OLD",
  orderedAt: "2026-02-20T12:00:00Z",
};

async function insertStore(tenantId: string, name: string) {
  const [store] = await database
    .insert(storeConnections)
    .values({
      tenantId,
      marketplace: "mock",
      externalShopId: `${name}-${tenantId}`,
      shopName: name,
    })
    .returning();
  if (!store) {
    throw new Error("loja não criada");
  }
  return store.id;
}

async function insertOrder(tenantId: string, storeConnectionId: string, seed: SeedOrder) {
  const [order] = await database
    .insert(orders)
    .values({
      tenantId,
      storeConnectionId,
      externalOrderId: seed.externalOrderId,
      status: seed.status,
      totalCents: seed.totalCents,
      marketplaceFeeCents: seed.marketplaceFeeCents,
      sellerShippingCents: seed.sellerShippingCents ?? null,
      marketplacePackId: seed.marketplacePackId ?? null,
      buyerName: seed.buyerName,
      orderedAt: new Date(seed.orderedAt),
      paidAt: seed.paidAt === undefined ? null : new Date(seed.paidAt),
      reversedAt: seed.reversedAt === undefined ? null : new Date(seed.reversedAt),
    })
    .returning();
  if (!order) {
    throw new Error("pedido não criado");
  }
  // A known cost comes from our catalog; an unknown one is an item of a listing that is not ours.
  await database.insert(orderItems).values(
    seed.items.map((item) => ({
      tenantId,
      orderId: order.id,
      supplierProductId: item.knownUnitCostCents === null ? null : catalog.productId,
      title: seed.title,
      quantity: item.quantity,
      unitPriceCents: seed.unitPriceCents,
      unitCostCents: item.knownUnitCostCents ?? 0,
    })),
  );
  if (seed.adjustments.length > 0) {
    // Recorded with the sale unless the seed says otherwise: a refund counts on its own date.
    const createdAt = new Date(seed.adjustedAt ?? seed.paidAt ?? seed.orderedAt);
    await database.insert(orderAdjustments).values(
      seed.adjustments.map((adjustment) => ({
        ...adjustment,
        tenantId,
        orderId: order.id,
        createdAt,
      })),
    );
  }
  return order.id;
}

function scope(overrides: Partial<ReportScope> = {}): ReportScope {
  return {
    tenantId: tenantA,
    range,
    ...overrides,
  };
}

/**
 * The order as the report reads it: the reseller's cost carries the payment fee, estimated on the
 * known items while no parcel was paid (decision of 15/12/2026).
 */
function asReported(order: OrderFinanceInput): OrderFinanceInput {
  const knownCents = order.items.reduce(
    (total, item) => total + (item.knownUnitCostCents ?? 0) * item.quantity,
    0,
  );
  return { ...order, payerFeeCents: estimatedPayerFeeCents(knownCents) };
}

/** What the reseller pays for products worth this much, the payment fee inside. */
function withPayerFee(costCents: number): number {
  return costCents + estimatedPayerFeeCents(costCents);
}

const expectedFinances = [...ORDERS_A1, ORDER_A2].map((order) =>
  computeOrderFinance(asReported(order)),
);
function expectedSum(key: Exclude<keyof OrderFinance, "costPending">): number {
  return expectedFinances.reduce((total, finance) => total + finance[key], 0);
}

beforeAll(async () => {
  catalog = await createTestSupplierProduct(database, {
    sku: "REPORTS-1",
    title: "Produto dos relatórios",
    costCents: 1000,
    suggestedPriceCents: 2000,
    imageUrls: [
      "https://cdn.example.com/relatorios-1.jpg",
      "https://cdn.example.com/relatorios-2.jpg",
    ],
  });
  tenants = await createTestTenants(database, 2);
  const [first, second] = tenants.ids;
  if (!first || !second) {
    throw new Error("tenants não criados");
  }
  tenantA = first;
  tenantB = second;
  storeA1 = await insertStore(tenantA, "Loja A1");
  storeA2 = await insertStore(tenantA, "Loja A2");
  const storeB = await insertStore(tenantB, "Loja B");
  for (const order of ORDERS_A1) {
    await insertOrder(tenantA, storeA1, order);
  }
  await insertOrder(tenantA, storeA2, ORDER_A2);
  await insertOrder(tenantA, storeA2, OUTSIDE_RANGE);
  await insertOrder(tenantB, storeB, { ...ORDER_A2, externalOrderId: "B-1" });
});

afterAll(async () => {
  await tenants.cleanup();
  await catalog.cleanup();
  await database.$client.end();
});

describe("sales summary", () => {
  it("matches the shared profit formula order by order", async () => {
    const summary = await getSalesSummary(database, scope());
    expect(summary).toMatchObject({
      orders: 3,
      cancelledOrders: 1,
      revenueCents: expectedSum("revenueCents"),
      costCents: expectedSum("costCents"),
      feeCents: expectedSum("feeCents"),
      refundCents: expectedSum("refundCents"),
      returnCents: expectedSum("returnCents"),
      commissionCents: expectedSum("commissionCents"),
      profitCents: expectedSum("profitCents"),
      pendingCostOrders: 0,
      pendingCostRevenueCents: 0,
    });
    expect(summary.averageTicketCents).toBe(Math.round(40_000 / 3));
  });

  it("filters by store", async () => {
    const summary = await getSalesSummary(database, scope({ storeConnectionId: storeA2 }));
    expect(summary).toMatchObject({ orders: 1, revenueCents: 20_000 });
  });

  it("never mixes tenants and returns zeros for an empty tenant", async () => {
    const otherTenant = await getSalesSummary(
      database,
      scope({ tenantId: tenantB, storeConnectionId: storeA1 }),
    );
    expect(otherTenant).toMatchObject({
      orders: 0,
      revenueCents: 0,
      profitCents: 0,
      averageTicketCents: null,
    });
  });
});

describe("listing preview and financial report", () => {
  it("give the same profit for the same sale", async () => {
    // A sale whose marketplace charged what the fee model estimates: the preview promised the
    // profit the financial page then shows.
    const feeSchedule = DEFAULT_FEE_SCHEDULE;
    // 14% of R$ 25,25 is 353,5 cents: the half cent the two sides must round alike.
    const sales = [
      { priceCents: 15_990, costCents: 7_450 },
      { priceCents: 2_525, costCents: 1_000 },
    ];
    const extra = await createTestTenants(database, 1);
    const [tenantId] = extra.ids;
    if (!tenantId) {
      throw new Error("tenant não criado");
    }
    try {
      const store = await insertStore(tenantId, "Loja da prévia");
      for (const [index, sale] of sales.entries()) {
        await insertOrder(tenantId, store, {
          ...ORDER_A2,
          externalOrderId: `PREVIEW-${index}`,
          totalCents: sale.priceCents,
          unitPriceCents: sale.priceCents,
          marketplaceFeeCents: estimatedMarketplaceFeeCents(sale, feeSchedule),
          items: [{ quantity: 1, knownUnitCostCents: sale.costCents }],
        });
      }
      const rows = await exportOrderFinancials(database, scope({ tenantId }), {
        filters: {},
        sort: { field: "orderedAt", direction: "asc" },
      });
      const reported = new Map(rows.map((row) => [row.externalOrderId, row.profitCents]));
      for (const [index, sale] of sales.entries()) {
        // The preview prices the product at what the reseller pays for it, the payment fee inside.
        const preview = estimateSale(
          { ...sale, costCents: withPayerFee(sale.costCents) },
          feeSchedule,
        );
        expect(reported.get(`PREVIEW-${index}`)).toBe(preview.profitCents);
      }
    } finally {
      await extra.cleanup();
    }
  });
});

describe("unknown item cost", () => {
  // A sale of a listing created outside SellBridge: its revenue is real, its cost is not known.
  const UNKNOWN_COST: SeedOrder = {
    ...ORDER_A2,
    externalOrderId: "UNK-1",
    orderedAt: "2026-03-02T15:00:00Z",
    title: "Anúncio de fora",
    items: [
      { quantity: 1, knownUnitCostCents: 9000 },
      { quantity: 1, knownUnitCostCents: null },
    ],
    adjustments: [
      { type: "refund", amountCents: 500 },
      { type: "return", amountCents: 700 },
      { type: "commission", amountCents: 300 },
    ],
  };
  // Not a sale: an unknown cost changes nothing, and its refund still counts as before.
  const CANCELLED_UNKNOWN: SeedOrder = {
    ...UNKNOWN_COST,
    externalOrderId: "UNK-CANCELLED",
    orderedAt: "2026-03-04T15:00:00Z",
    status: "cancelled",
    adjustments: [{ type: "refund", amountCents: 400 }],
  };
  const KNOWN_COST: SeedOrder = { ...ORDER_A2, externalOrderId: "KNOWN-1" };
  let extra: Awaited<ReturnType<typeof createTestTenants>>;
  let tenantId = "";

  beforeAll(async () => {
    extra = await createTestTenants(database, 1);
    tenantId = extra.ids[0] ?? "";
    const store = await insertStore(tenantId, "Loja com anúncio de fora");
    await insertOrder(tenantId, store, KNOWN_COST);
    await insertOrder(tenantId, store, UNKNOWN_COST);
    await insertOrder(tenantId, store, CANCELLED_UNKNOWN);
  });

  afterAll(async () => {
    await extra.cleanup();
  });

  const known = computeOrderFinance(asReported(KNOWN_COST));

  it("keeps the revenue whole and the order out of the profit", async () => {
    const summary = await getSalesSummary(database, scope({ tenantId }));
    expect(summary).toMatchObject({
      orders: 2,
      revenueCents: 40_000,
      pendingCostOrders: 1,
      pendingCostRevenueCents: 20_000,
      costCents: known.costCents,
      feeCents: known.feeCents,
      refundCents: 400,
      returnCents: 0,
      commissionCents: 0,
      profitCents: known.profitCents - 400,
    });
  });

  it.each([UNKNOWN_COST, CANCELLED_UNKNOWN])(
    "matches the shared formula for $externalOrderId",
    async (seed) => {
      const [row] = await exportOrderFinancials(database, scope({ tenantId }), {
        filters: { search: seed.externalOrderId },
        sort: { field: "orderedAt", direction: "asc" },
      });
      const expected = computeOrderFinance(asReported(seed));
      expect(expected.costPending).toBe(seed.status !== "cancelled");
      expect(row).toMatchObject(expected);
    },
  );

  it("puts the pending revenue on its day of the timeseries", async () => {
    const points = await getSalesTimeseries(database, scope({ tenantId }), "day");
    expect(points[1]).toMatchObject({
      date: "2026-03-02",
      orders: 1,
      revenueCents: 20_000,
      pendingCostRevenueCents: 20_000,
      profitCents: 0,
    });
    expect(points[5]).toMatchObject({ date: "2026-03-06", pendingCostRevenueCents: 0 });
  });

  it("flags the row in the list and the store breakdown", async () => {
    const page = await listOrderFinancials(database, scope({ tenantId }), {
      filters: {},
      sort: { field: "orderedAt", direction: "asc" },
      pagination: { page: 1, pageSize: 10 },
    });
    expect(page.items.map((item) => [item.externalOrderId, item.costPending])).toEqual([
      ["UNK-1", true],
      ["UNK-CANCELLED", false],
      ["KNOWN-1", false],
    ]);
    const [store] = await getSalesByStore(database, scope({ tenantId }));
    expect(store).toMatchObject({
      revenueCents: 40_000,
      pendingCostRevenueCents: 20_000,
      // The cancelled order's refund still counts, as for any order that is not a sale.
      profitCents: known.profitCents - 400,
    });
  });

  it("never shows another tenant's pending orders", async () => {
    const summary = await getSalesSummary(database, scope());
    expect(summary).toMatchObject({ pendingCostOrders: 0, pendingCostRevenueCents: 0 });
  });
});

describe("large orders", () => {
  it("adds up an item whose cost times quantity passes the database integer", async () => {
    // 20.000 units at R$ 2.000,00 cost R$ 40 milhões: 4.000.000.000 cents, above int4.
    const store = await insertStore(tenantB, `Atacado ${tenantB}`);
    await database.insert(orders).values({
      tenantId: tenantB,
      storeConnectionId: store,
      externalOrderId: "B-ATACADO",
      status: "paid",
      totalCents: 2_000_000_000,
      orderedAt: new Date("2026-03-02T15:00:00Z"),
    });
    const [order] = await database
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.externalOrderId, "B-ATACADO"));
    await database.insert(orderItems).values({
      tenantId: tenantB,
      orderId: order?.id ?? "",
      supplierProductId: catalog.productId,
      title: "Caixa atacado",
      quantity: 20_000,
      unitPriceCents: 300_000,
      unitCostCents: 200_000,
    });

    const wholesale = scope({ tenantId: tenantB, storeConnectionId: store });
    expect((await getSalesSummary(database, wholesale)).costCents).toBe(
      withPayerFee(4_000_000_000),
    );
    expect((await getTopProducts(database, wholesale, 5))[0]).toMatchObject({
      revenueCents: 6_000_000_000,
    });
  });
});

describe("timeseries", () => {
  it("returns one bucket per Brazil day, filling gaps with zero", async () => {
    const points = await getSalesTimeseries(database, scope(), "day");
    expect(points).toHaveLength(7);
    expect(points[0]).toMatchObject({ date: "2026-03-01", orders: 1, revenueCents: 10_000 });
    expect(points[1]).toMatchObject({ date: "2026-03-02", orders: 0, revenueCents: 0 });
    expect(points[2]).toMatchObject({ date: "2026-03-03", orders: 1, revenueCents: 10_000 });
    expect(points.reduce((total, point) => total + point.profitCents, 0)).toBe(
      expectedSum("profitCents"),
    );
  });

  it("returns one bucket per Brazil hour for a single day", async () => {
    // March 3 in Brasília: 03:00 UTC on March 3 to 03:00 UTC on March 4.
    const day = { from: new Date("2026-03-03T03:00:00Z"), to: new Date("2026-03-04T03:00:00Z") };
    const points = await getSalesTimeseries(database, scope({ range: day }), "hour");
    expect(points).toHaveLength(24);
    expect(points[0]).toMatchObject({ date: "2026-03-03T00:00", orders: 0 });
    // A-2 was ordered at 23:30 in Brasília.
    expect(points[23]).toMatchObject({ date: "2026-03-03T23:00", orders: 1, revenueCents: 10_000 });
  });
});

describe("breakdowns", () => {
  it("groups revenue by store and ranks top products", async () => {
    const byStore = await getSalesByStore(database, scope());
    expect(byStore.map((store) => [store.storeName, store.revenueCents])).toEqual([
      ["Loja A1", 20_000],
      ["Loja A2", 20_000],
    ]);
    expect(byStore.map((store) => store.marketplace)).toEqual(["mock", "mock"]);
    const top = await getTopProducts(database, scope());
    expect(top.at(0)).toMatchObject({
      title: "Tênis",
      units: 1,
      revenueCents: 20_000,
      imageUrl: "https://cdn.example.com/relatorios-1.jpg",
    });
    expect(top.map((product) => product.title)).not.toContain("Bolsa");
  });
});

describe("payment fee in the reseller's cost", () => {
  it("counts the fee a paid parcel was charged instead of the estimate", async () => {
    const extra = await createTestTenants(database, 1);
    const [tenantId] = extra.ids;
    if (!tenantId) {
      throw new Error("tenant não criado");
    }
    try {
      const store = await insertStore(tenantId, "Loja que pagou");
      const orderId = await insertOrder(tenantId, store, {
        ...ORDER_A2,
        externalOrderId: "PAID-FEE",
      });
      const [shipment] = await database
        .insert(orderShipments)
        .values({
          tenantId,
          orderId,
          supplierId: catalog.supplierId,
          address: testAddress,
          items: [],
        })
        .returning({ id: orderShipments.id });
      await database.insert(shipmentPayments).values({
        shipmentId: shipment?.id ?? "",
        supplierId: catalog.supplierId,
        provider: "asaas",
        status: "approved",
        amountCents: 9000,
        platformFeeCents: 360,
        platformFeeBasisPoints: 400,
        payerFeeCents: 99,
      });

      const [row] = await exportOrderFinancials(database, scope({ tenantId }), {
        filters: {},
        sort: { field: "orderedAt", direction: "asc" },
      });

      expect(row?.costCents).toBe(9099);
    } finally {
      await extra.cleanup();
    }
  });

  it("keeps the store's own stock at its cost, with no payment fee", async () => {
    const extra = await createTestTenants(database, 1);
    const [tenantId] = extra.ids;
    if (!tenantId) {
      throw new Error("tenant não criado");
    }
    const own = await createTestSupplierProduct(database, {
      sku: "OWN-STOCK-FEE",
      title: "Estoque próprio",
      costCents: 9000,
      suggestedPriceCents: 20_000,
    });
    try {
      await database
        .update(suppliers)
        .set({ catalogKind: "seller", ownerTenantId: tenantId })
        .where(eq(suppliers.id, own.supplierId));
      const store = await insertStore(tenantId, "Loja com estoque próprio");
      const orderId = await insertOrder(tenantId, store, {
        ...ORDER_A2,
        externalOrderId: "OWN-STOCK",
      });
      await database
        .update(orderItems)
        .set({ supplierProductId: own.productId })
        .where(eq(orderItems.orderId, orderId));

      const [row] = await exportOrderFinancials(database, scope({ tenantId }), {
        filters: {},
        sort: { field: "orderedAt", direction: "asc" },
      });
      const detail = await getOrderDetail(database, tenantId, orderId);

      expect(row?.costCents).toBe(9000);
      expect(detail.payerFeeCents).toBe(0);
      expect(detail.supplierParcels).toEqual([]);
    } finally {
      await extra.cleanup();
      await own.cleanup();
    }
  });

  it("estimates an unpaid parcel's fee exactly as the price screens do", async () => {
    // From zero to about R$ 5.000,00, 1237 cents apart: low, turning point and high amounts.
    const rows = await database.execute<{ amount: string; fee: string }>(
      sql`select a as amount, ${standardPayerFeeSql(sql`a`)} as fee from generate_series(0::bigint, 494800::bigint, 1237::bigint) a`,
    );

    const mismatches = [...rows].filter(
      (row) => Number(row.fee) !== estimatedPayerFeeCents(Number(row.amount)),
    );
    expect([...rows]).toHaveLength(401);
    expect(mismatches).toEqual([]);
  });
});

describe("order financials list", () => {
  const pagination = { page: 1, pageSize: 2 };

  it("sorts by profit and paginates on the server", async () => {
    const page = await listOrderFinancials(database, scope(), {
      filters: {},
      sort: { field: "profit", direction: "desc" },
      pagination,
    });
    expect(page.total).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.externalOrderId)).toEqual(["A-4", "A-1"]);
  });

  it("filters by statuses and searches by buyer or product", async () => {
    const returned = await listOrderFinancials(database, scope(), {
      filters: { statuses: ["returned"] },
      sort: { field: "orderedAt", direction: "desc" },
      pagination,
    });
    expect(returned.items.map((item) => item.externalOrderId)).toEqual(["A-3"]);
    expect(returned.items.at(0)?.returnCents).toBe(8000);

    const inTransit = await listOrderFinancials(database, scope(), {
      filters: { statuses: ["paid", "shipped"] },
      sort: { field: "orderedAt", direction: "asc" },
      pagination,
    });
    expect(inTransit.items.map((item) => item.status).toSorted()).toEqual(["paid", "shipped"]);

    const byProduct = await listOrderFinancials(database, scope(), {
      filters: { search: "camis" },
      sort: { field: "orderedAt", direction: "desc" },
      pagination,
    });
    expect(byProduct.items.map((item) => item.externalOrderId)).toEqual(["A-2"]);
    expect(byProduct.items.at(0)?.product?.title).toMatch(/camis/i);
  });

  it("exports every matching row with the same numbers", async () => {
    const rows = await exportOrderFinancials(database, scope(), {
      filters: {},
      sort: { field: "orderedAt", direction: "asc" },
    });
    expect(rows.map((row) => row.externalOrderId)).toEqual(["A-1", "A-2", "A-3", "A-4"]);
    expect(rows.reduce((total, row) => total + row.profitCents, 0)).toBe(
      expectedSum("profitCents"),
    );
  });

  it("counts an order awaiting payment neither as a sale nor as cancelled", async () => {
    const extra = await createTestTenants(database, 1);
    const [tenantId] = extra.ids;
    if (!tenantId) {
      throw new Error("tenant não criado");
    }
    try {
      const store = await insertStore(tenantId, "Loja pendente");
      await insertOrder(tenantId, store, {
        ...ORDER_A2,
        externalOrderId: "PEND-1",
        status: "pending",
      });
      const summary = await getSalesSummary(database, scope({ tenantId }));
      expect(summary).toMatchObject({ orders: 0, cancelledOrders: 0, revenueCents: 0 });
    } finally {
      await extra.cleanup();
    }
  });

  it("counts a sale in the period it was paid, and an unpaid order where it was placed", async () => {
    const extra = await createTestTenants(database, 1);
    const [tenantId] = extra.ids;
    if (!tenantId) {
      throw new Error("tenant não criado");
    }
    try {
      const store = await insertStore(tenantId, "Loja do mês");
      // Placed on 27 Feb, paid on 2 Mar: a March sale.
      await insertOrder(tenantId, store, {
        ...ORDER_A2,
        externalOrderId: "LATE-1",
        orderedAt: "2026-02-27T15:00:00Z",
        paidAt: "2026-03-02T15:00:00Z",
      });
      await insertOrder(tenantId, store, {
        ...ORDER_A2,
        externalOrderId: "UNPAID-1",
        status: "pending",
        orderedAt: "2026-03-03T15:00:00Z",
        totalCents: 7000,
      });
      const february = { from: new Date("2026-02-01T03:00:00Z"), to: range.from };

      const marchSummary = await getSalesSummary(database, scope({ tenantId }));
      const februarySummary = await getSalesSummary(database, scope({ tenantId, range: february }));
      const marchList = await listOrderFinancials(database, scope({ tenantId }), {
        filters: {},
        sort: { field: "orderedAt", direction: "desc" },
        pagination: { page: 1, pageSize: 10 },
      });
      const marchDays = await getSalesTimeseries(database, scope({ tenantId }), "day");

      expect(marchSummary).toMatchObject({
        orders: 1,
        revenueCents: 20_000,
        unpaidOrders: 1,
        unpaidTotalCents: 7000,
      });
      expect(februarySummary).toMatchObject({ orders: 0, revenueCents: 0, unpaidOrders: 0 });
      expect(
        marchList.items.map((row) => [row.externalOrderId, row.paidAt?.toISOString() ?? null]),
      ).toEqual([
        ["UNPAID-1", null],
        ["LATE-1", "2026-03-02T15:00:00.000Z"],
      ]);
      expect(marchDays.find((point) => point.date === "2026-03-02")?.revenueCents).toBe(20_000);
    } finally {
      await extra.cleanup();
    }
  });

  it("adds item costs past the 32-bit integer without failing the report", async () => {
    const extra = await createTestTenants(database, 1);
    const [tenantId] = extra.ids;
    if (!tenantId) {
      throw new Error("tenant não criado");
    }
    try {
      const store = await insertStore(tenantId, "Loja grande");
      // 1.000 units costing R$ 30.000,00 each: R$ 30 mi, more than an int4 holds.
      await insertOrder(tenantId, store, {
        ...ORDER_A2,
        externalOrderId: "BIG-1",
        unitPriceCents: 1,
        items: [{ quantity: 1000, knownUnitCostCents: 3_000_000 }],
      });
      const summary = await getSalesSummary(database, scope({ tenantId }));
      expect(summary.costCents).toBe(withPayerFee(3_000_000_000));
    } finally {
      await extra.cleanup();
    }
  });

  it("exports a period exactly at the row limit and refuses one past it", async () => {
    const sort = { field: "orderedAt", direction: "asc" } as const;
    expect(
      await exportOrderFinancials(database, scope(), { filters: {}, sort, maxRows: 4 }),
    ).toHaveLength(4);
    await expect(
      exportOrderFinancials(database, scope(), { filters: {}, sort, maxRows: 3 }),
    ).rejects.toMatchObject({ code: "VALIDATION", message: expect.stringContaining("mais de 3") });
  });
});

/** Runs a test on a tenant of its own, with one store, and removes it afterwards. */
async function withTenant(run: (tenantId: string, store: string) => Promise<void>) {
  const extra = await createTestTenants(database, 1);
  const [tenantId] = extra.ids;
  if (!tenantId) {
    throw new Error("tenant não criado");
  }
  try {
    await run(tenantId, await insertStore(tenantId, "Loja do fechamento"));
  } finally {
    await extra.cleanup();
  }
}

describe("month closing: each thing counts in the period it happened", () => {
  const february = { from: new Date("2026-02-01T03:00:00Z"), to: range.from };
  // R$ 100 sale, R$ 40 of products and R$ 12 of fees: R$ 48 of profit.
  const SALE: SeedOrder = {
    externalOrderId: "CLOSE-1",
    orderedAt: "2026-02-27T15:00:00Z",
    paidAt: "2026-02-27T15:00:00Z",
    buyerName: "Paula",
    title: "Saia",
    unitPriceCents: 10_000,
    status: "delivered",
    totalCents: 10_000,
    marketplaceFeeCents: 1200,
    items: [{ quantity: 1, knownUnitCostCents: 4000 }],
    adjustments: [],
  };
  /** R$ 100,00 sold, R$ 40,00 in products with the payment fee inside, R$ 12,00 of fee. */
  const SALE_COST_CENTS = withPayerFee(4000);
  const SALE_PROFIT_CENTS = 10_000 - SALE_COST_CENTS - 1200;
  const statementQuery = {
    filters: {},
    sort: { field: "orderedAt", direction: "desc" },
    pagination: { page: 1, pageSize: 10 },
  } as const;

  it("keeps a closed month's sale when it is cancelled the next month", async () => {
    await withTenant(async (tenantId, store) => {
      const orderId = await insertOrder(tenantId, store, SALE);
      const before = await getSalesSummary(database, scope({ tenantId, range: february }));

      // Cancelled on 3 March: February is over, so March takes the sale back.
      await database
        .update(orders)
        .set({ status: "cancelled", reversedAt: new Date("2026-03-03T15:00:00Z") })
        .where(eq(orders.id, orderId));
      const after = await getSalesSummary(database, scope({ tenantId, range: february }));

      expect(before).toMatchObject({
        orders: 1,
        revenueCents: 10_000,
        profitCents: SALE_PROFIT_CENTS,
      });
      expect(after).toEqual(before);
    });
  });

  it("takes a sale of an earlier month back in the month it was cancelled", async () => {
    await withTenant(async (tenantId, store) => {
      await insertOrder(tenantId, store, {
        ...SALE,
        status: "cancelled",
        reversedAt: "2026-03-03T15:00:00Z",
      });

      const march = await getSalesSummary(database, scope({ tenantId }));
      const days = await getSalesTimeseries(database, scope({ tenantId }), "day");
      const list = await listOrderFinancials(database, scope({ tenantId }), statementQuery);
      const februaryList = await listOrderFinancials(
        database,
        scope({ tenantId, range: february }),
        statementQuery,
      );

      expect(march).toMatchObject({
        orders: 0,
        cancelledOrders: 0,
        revenueCents: -10_000,
        costCents: -SALE_COST_CENTS,
        feeCents: -1200,
        profitCents: -SALE_PROFIT_CENTS,
        reversedEarlierOrders: 1,
        reversedEarlierRevenueCents: 10_000,
        averageTicketCents: null,
      });
      expect(days.find((point) => point.date === "2026-03-03")?.revenueCents).toBe(-10_000);
      expect(list.items).toMatchObject([
        {
          externalOrderId: "CLOSE-1",
          fromEarlierPeriod: true,
          countsAsSale: false,
          revenueCents: -10_000,
          profitCents: -SALE_PROFIT_CENTS,
          entryDate: new Date("2026-03-03T15:00:00Z"),
        },
      ]);
      expect(februaryList.items).toMatchObject([
        { externalOrderId: "CLOSE-1", fromEarlierPeriod: false, countsAsSale: true },
      ]);
    });
  });

  it("lists each order once when only the orders filed in the period are asked for", async () => {
    await withTenant(async (tenantId, store) => {
      await insertOrder(tenantId, store, {
        ...SALE,
        status: "cancelled",
        reversedAt: "2026-03-03T15:00:00Z",
      });

      const march = await listOrderFinancials(database, scope({ tenantId }), {
        ...statementQuery,
        filters: { filedInPeriodOnly: true },
      });

      expect(march.items).toEqual([]);
    });
  });

  it("leaves a sale paid and cancelled in the same month out of it", async () => {
    await withTenant(async (tenantId, store) => {
      await insertOrder(tenantId, store, {
        ...SALE,
        orderedAt: "2026-03-02T15:00:00Z",
        paidAt: "2026-03-02T15:00:00Z",
        status: "cancelled",
        reversedAt: "2026-03-04T15:00:00Z",
      });

      const march = await getSalesSummary(database, scope({ tenantId }));

      expect(march).toMatchObject({
        orders: 0,
        cancelledOrders: 1,
        revenueCents: 0,
        profitCents: 0,
        reversedEarlierOrders: 0,
      });
    });
  });

  it("counts a refund in the month it was made, not in the month of the sale", async () => {
    await withTenant(async (tenantId, store) => {
      await insertOrder(tenantId, store, {
        ...SALE,
        adjustments: [{ type: "refund", amountCents: 500 }],
        adjustedAt: "2026-03-05T15:00:00Z",
      });

      const februarySummary = await getSalesSummary(database, scope({ tenantId, range: february }));
      const march = await getSalesSummary(database, scope({ tenantId }));
      const list = await listOrderFinancials(database, scope({ tenantId }), statementQuery);

      expect(februarySummary).toMatchObject({
        revenueCents: 10_000,
        refundCents: 0,
        profitCents: SALE_PROFIT_CENTS,
      });
      expect(march).toMatchObject({
        orders: 0,
        revenueCents: 0,
        refundCents: 500,
        profitCents: -500,
      });
      expect(list.items).toMatchObject([
        { externalOrderId: "CLOSE-1", fromEarlierPeriod: true, revenueCents: 0, refundCents: 500 },
      ]);
    });
  });
});

// Regression: each order of a Mercado Livre cart reports the cart's one shipment, so its cost was
// counted once per order (security review of 17/11/2026).
describe("a Mercado Livre cart shipped as one parcel", () => {
  const FIRST: SeedOrder = {
    ...ORDER_A2,
    externalOrderId: "CART-1",
    marketplacePackId: "PACK-1",
    sellerShippingCents: 2000,
  };
  const SECOND: SeedOrder = { ...FIRST, externalOrderId: "CART-2" };
  let extra: Awaited<ReturnType<typeof createTestTenants>>;
  let tenantId = "";

  beforeAll(async () => {
    extra = await createTestTenants(database, 1);
    tenantId = extra.ids[0] ?? "";
    const store = await insertStore(tenantId, "Loja do carrinho");
    await insertOrder(tenantId, store, FIRST);
    await insertOrder(tenantId, store, SECOND);
  });

  afterAll(async () => {
    await extra.cleanup();
  });

  async function detailOf(externalOrderId: string) {
    const [row] = await database
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.externalOrderId, externalOrderId));
    return getOrderDetail(database, tenantId, row?.id ?? "");
  }

  it("counts the cart's shipping once in the report", async () => {
    const summary = await getSalesSummary(database, scope({ tenantId }));

    expect(summary.feeCents).toBe(2 * FIRST.marketplaceFeeCents + 2000);
  });

  it("shows the cart's shipping on its first order only", async () => {
    const first = await detailOf("CART-1");
    const second = await detailOf("CART-2");

    expect(first.sellerShippingCents).toBe(2000);
    expect(second.sellerShippingCents).toBe(0);
  });
});
