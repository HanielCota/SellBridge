import type {
  OrderDetail,
  OrderDetailItem,
  OrderFinancialRow,
} from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { presentOrderDetail, presentOrderSummary } from "./orders.presenter";

const detail: OrderDetail = {
  id: "order-1",
  externalOrderId: "ML-1",
  storeConnectionId: "store-1",
  storeName: "Loja da Ana",
  marketplace: "mercado_livre",
  status: "delivered",
  totalCents: 10_000,
  marketplaceFeeCents: 1400,
  sellerShippingCents: 0,
  buyerName: "Mariana",
  orderedAt: new Date("2026-03-01T13:00:00Z"),
  paidAt: new Date("2026-03-01T13:00:00Z"),
  deliveredAt: new Date("2026-03-04T15:00:00Z"),
  payerFeeCents: 199,
  supplierParcels: [{ supplierId: "supplier-1", costCents: 4000, paidFeeCents: null }],
  items: [
    {
      id: "item-1",
      title: "Vestido",
      quantity: 2,
      unitPriceCents: 5000,
      unitCostCents: 2000,
      listingId: "listing-1",
      listingStatus: "published",
      listingUrl: "https://produto.mercadolivre.com.br/MLB-1",
      productId: "product-1",
      supplierId: "supplier-1",
      imageUrl: null,
      categoryName: null,
    },
  ],
  adjustments: [
    {
      id: "adjustment-1",
      type: "commission",
      amountCents: 300,
      reason: null,
      createdAt: new Date("2026-03-05T10:00:00Z"),
    },
  ],
};

describe("presentOrderDetail", () => {
  it("computes the totals with the reports' formula, with no SellBridge fee", () => {
    // 10000 − (4000 + 1,99 payment fee) − 1400 + 300 = 4701
    expect(presentOrderDetail(detail).totals).toEqual({
      revenueCents: 10_000,
      costCents: 4199,
      marketplaceFeeCents: 1400,
      refundsCents: 0,
      returnsCents: 0,
      commissionsCents: 300,
      platformFeeCents: 0,
      profitCents: 4701,
      pendingCostRevenueCents: 0,
    });
  });

  it("keeps an order with an item outside the catalog out of the profit", () => {
    const outside: OrderDetailItem = {
      id: "item-2",
      quantity: 1,
      unitPriceCents: 3000,
      title: "Anúncio de fora",
      unitCostCents: 0,
      listingId: null,
      listingStatus: null,
      listingUrl: null,
      productId: null,
      supplierId: null,
      imageUrl: null,
      categoryName: null,
    };
    const dto = presentOrderDetail({ ...detail, items: [...detail.items, outside] });
    expect(dto.totals).toEqual({
      revenueCents: 10_000,
      costCents: 0,
      marketplaceFeeCents: 0,
      refundsCents: 0,
      returnsCents: 0,
      commissionsCents: 0,
      platformFeeCents: 0,
      profitCents: 0,
      pendingCostRevenueCents: 10_000,
    });
  });

  it("shows the reseller's unit price on the items and keeps the totals on the stored costs", () => {
    const priced = detail.items.map((item) => ({ ...item, unitCostCents: 2199 }));

    const dto = presentOrderDetail(detail, priced);

    expect(dto.items[0]?.unitCostCents).toBe(2199);
    expect(dto.totals).toEqual(presentOrderDetail(detail).totals);
  });

  it("names the store and dates everything in ISO", () => {
    const dto = presentOrderDetail(detail);
    expect(dto).toMatchObject({
      storeId: "store-1",
      orderedAt: "2026-03-01T13:00:00.000Z",
      deliveredAt: "2026-03-04T15:00:00.000Z",
    });
    expect(dto.adjustments[0]?.createdAt).toBe("2026-03-05T10:00:00.000Z");
    // The ad's status and link stay inside the app: the public order item keeps its shape.
    expect(dto.items[0]).toEqual({
      id: "item-1",
      title: "Vestido",
      quantity: 2,
      unitPriceCents: 5000,
      unitCostCents: 2000,
      listingId: "listing-1",
      productId: "product-1",
    });
  });

  it("counts no revenue for a cancelled order", () => {
    const cancelled = presentOrderDetail({ ...detail, status: "cancelled", adjustments: [] });
    expect(cancelled.totals).toMatchObject({ revenueCents: 0, costCents: 0, profitCents: 0 });
  });
});

describe("presentOrderSummary", () => {
  const row: OrderFinancialRow = {
    id: "order-1",
    externalOrderId: "ML-1",
    orderedAt: new Date("2026-03-01T13:00:00Z"),
    paidAt: new Date("2026-03-02T09:00:00Z"),
    reversedAt: null,
    entryDate: new Date("2026-03-02T09:00:00Z"),
    fromEarlierPeriod: false,
    countsAsSale: true,
    deliveredAt: null,
    status: "paid",
    storeConnectionId: "store-1",
    storeName: "Loja da Ana",
    buyerName: null,
    items: "Vestido (x2)",
    revenueCents: 10_000,
    costCents: 4000,
    feeCents: 1400,
    refundCents: 100,
    returnCents: 0,
    commissionCents: 0,
    profitCents: 4500,
    costPending: false,
    pendingCostRevenueCents: 0,
    product: null,
  };

  it("renames the report fields to the public ones", () => {
    expect(presentOrderSummary(row)).toMatchObject({
      storeId: "store-1",
      status: "paid",
      paidAt: "2026-03-02T09:00:00.000Z",
      deliveredAt: null,
      itemsSummary: "Vestido (x2)",
      totals: {
        marketplaceFeeCents: 1400,
        refundsCents: 100,
        platformFeeCents: 0,
        profitCents: 4500,
      },
    });
  });

  it("fails loudly on a status the API does not know", () => {
    expect(() => presentOrderSummary({ ...row, status: "lost" })).toThrow(ZodError);
  });
});
