import { beforeEach, describe, expect, it, vi } from "vitest";

interface LinkedResult {
  orderId: string;
  linkedItems: number;
  remembered: boolean;
  stockMoves: number;
  paidOrderIds: string[];
}

const mocks = vi.hoisted(() => ({
  getSellableProducts: vi.fn<() => Promise<{ id: string; costCents: number }[]>>(),
  linkOrderItemToProduct: vi.fn<() => Promise<LinkedResult>>(),
  enqueueAutoForward: vi.fn<(orderId: string) => Promise<void>>(),
}));

vi.mock("@sellbridge/database/repositories", () => ({
  getSellableProducts: mocks.getSellableProducts,
  linkOrderItemToProduct: mocks.linkOrderItemToProduct,
  listAdsWithoutProduct: vi.fn<() => Promise<never[]>>(),
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/queues", () => ({ enqueueAutoForward: mocks.enqueueAutoForward }));
vi.mock("@/lib/server/stock-sync", () => ({ requestStockSync: vi.fn<() => Promise<boolean>>() }));

const { linkOrderItem, linkOrderItems } = await import("./listing-link.server");

function linkedResult(paidOrderIds: string[]): LinkedResult {
  return {
    orderId: paidOrderIds[0] ?? "order-x",
    linkedItems: 1,
    remembered: true,
    stockMoves: 0,
    paidOrderIds,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSellableProducts.mockResolvedValue([{ id: "product-1", costCents: 2_000 }]);
  mocks.enqueueAutoForward.mockResolvedValue(undefined);
});

describe("asking for the auto-forward after a product is tied", () => {
  it("asks to forward the paid order again once its product is tied", async () => {
    mocks.linkOrderItemToProduct.mockResolvedValue(linkedResult(["order-1"]));

    await linkOrderItem("tenant-1", { orderItemId: "item-1", productId: "product-1" });

    expect(mocks.enqueueAutoForward).toHaveBeenCalledWith("order-1");
  });

  it("asks once per order when several items of the same sale are tied together", async () => {
    mocks.linkOrderItemToProduct
      .mockResolvedValueOnce(linkedResult(["order-1"]))
      .mockResolvedValueOnce(linkedResult(["order-1", "order-2"]));

    await linkOrderItems("tenant-1", [
      { orderItemId: "item-1", productId: "product-1" },
      { orderItemId: "item-2", productId: "product-1" },
    ]);

    expect(mocks.enqueueAutoForward.mock.calls.map(([orderId]) => orderId).toSorted()).toEqual([
      "order-1",
      "order-2",
    ]);
  });

  it("keeps the link when the forward request fails", async () => {
    mocks.linkOrderItemToProduct.mockResolvedValue(linkedResult(["order-1"]));
    mocks.enqueueAutoForward.mockRejectedValue(new Error("redis down"));

    const result = await linkOrderItem("tenant-1", {
      orderItemId: "item-1",
      productId: "product-1",
    });

    expect(result).toEqual({ linkedItems: 1, remembered: true });
  });
});
