import { DEFAULT_FEE_SCHEDULE } from "@sellbridge/shared/fee-model";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findLiveListingsOfProducts: vi.fn<() => Promise<unknown[]>>(),
  pauseListingsLosingMoney:
    vi.fn<
      (database: unknown, tenantId: string, losing: { listingId: string }[]) => Promise<number>
    >(),
}));

vi.mock("@/lib/server/database", () => ({ database: {} }));
// Suppliers here receive on Mercado Pago: no payment fee goes on top of their costs.
vi.mock("@/features/supplier-payments/asaas.server", () => ({
  asaasContext: () => null,
  ownStockSupplierIds: async () => new Set<string>(),
  receivingAccountsOf: async () => ({ receiving: { provider: "mercado_pago" }, asaas: null }),
}));
vi.mock("@/lib/server/environment", () => ({ environment: {} }));
vi.mock("@sellbridge/shared/fee-schedule", () => ({
  feeScheduleFrom: () => DEFAULT_FEE_SCHEDULE,
}));
vi.mock("./mercado-livre-rates.server", () => ({ readMercadoLivreRates: async () => null }));
vi.mock("@sellbridge/database/repositories", () => mocks);

const { costRiseLoss, pauseListingsLosingMoneyAfterCostChange } =
  await import("./listing-loss-pause.server");

function liveListing(listingId: string, tenantId: string, priceCents: number) {
  return {
    tenantId,
    listingId,
    title: `Bolsa ${listingId}`,
    productId: "bag",
    supplierId: "supplier-1",
    priceCents,
    costCents: 9_500,
    weightGrams: 500,
    storeIds: ["store-1"],
    marketplaces: ["mercado_livre"],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pauseListingsLosingMoney.mockImplementation(
    async (_database, _tenant, losing) => losing.length,
  );
});

describe("costRiseLoss", () => {
  it("counts the live listings and resellers a new cost puts at a loss after the fees", async () => {
    // R$ 219,90 still pays R$ 95,00, but not R$ 200,00 once the marketplace takes its part.
    mocks.findLiveListingsOfProducts.mockResolvedValue([
      liveListing("ana", "tenant-a", 21_990),
      liveListing("bia", "tenant-b", 21_990),
      liveListing("cara", "tenant-c", 99_990),
    ]);

    const loss = await costRiseLoss("bag", 20_000);

    expect(loss).toEqual({ listings: 2, resellers: 2 });
  });

  it("finds no loss while the prices still pay the new cost", async () => {
    mocks.findLiveListingsOfProducts.mockResolvedValue([liveListing("ana", "tenant-a", 21_990)]);

    const loss = await costRiseLoss("bag", 10_000);

    expect(loss).toEqual({ listings: 0, resellers: 0 });
  });
});

describe("pauseListingsLosingMoneyAfterCostChange", () => {
  it("pauses, reseller by reseller, only the listings whose price now loses money", async () => {
    mocks.findLiveListingsOfProducts.mockResolvedValue([
      { ...liveListing("ana", "tenant-a", 21_990), costCents: 20_000 },
      { ...liveListing("cara", "tenant-c", 99_990), costCents: 20_000 },
    ]);

    const paused = await pauseListingsLosingMoneyAfterCostChange(["bag"]);

    expect(paused).toBe(1);
    expect(mocks.pauseListingsLosingMoney).toHaveBeenCalledOnce();
    expect(mocks.pauseListingsLosingMoney).toHaveBeenCalledWith(
      {},
      "tenant-a",
      [expect.objectContaining({ listingId: "ana", title: "Bolsa ana" })],
      "supplier_cost",
    );
  });

  it("does nothing when no product cost went up", async () => {
    const paused = await pauseListingsLosingMoneyAfterCostChange([]);

    expect(paused).toBe(0);
    expect(mocks.findLiveListingsOfProducts).not.toHaveBeenCalled();
  });
});
