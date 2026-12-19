import { describe, expect, it, vi } from "vitest";
import {
  listFeeCheckGroups,
  sumPlanRevenue,
  sumResellerSales,
} from "@sellbridge/database/repositories";
import { loadPlatformRevenue } from "./revenue.server";

type RevenueRepositories = typeof import("@sellbridge/database/repositories");

vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@sellbridge/database/repositories", () => ({
  countNewSubscribers: vi.fn<RevenueRepositories["countNewSubscribers"]>().mockResolvedValue(0),
  countSubscribers: vi.fn<RevenueRepositories["countSubscribers"]>().mockResolvedValue(0),
  listFeeCheckGroups: vi.fn<RevenueRepositories["listFeeCheckGroups"]>().mockResolvedValue([]),
  listResellersNearFreeLimit: vi
    .fn<RevenueRepositories["listResellersNearFreeLimit"]>()
    .mockResolvedValue([]),
  listSubscribers: vi.fn<RevenueRepositories["listSubscribers"]>().mockResolvedValue([]),
  sumPlanRevenue: vi
    .fn<RevenueRepositories["sumPlanRevenue"]>()
    .mockResolvedValue({ receivedCents: 0, chargeCount: 0 }),
  sumResellerSales: vi
    .fn<RevenueRepositories["sumResellerSales"]>()
    .mockResolvedValue({ totalCents: 0, orderCount: 0, resellerCount: 0 }),
}));

describe("loadPlatformRevenue", () => {
  it("compares plans and fees over the same calendar days while keeping the sales cutoff by time", async () => {
    await loadPlatformRevenue({ search: {}, now: new Date("2026-12-17T12:00:00.000Z") });

    expect(sumPlanRevenue).toHaveBeenNthCalledWith(2, expect.anything(), {
      fromDate: "2026-11-01",
      toDate: "2026-11-17",
    });
    expect(listFeeCheckGroups).toHaveBeenCalledWith(expect.anything(), {
      from: new Date("2026-11-01T03:00:00.000Z"),
      to: new Date("2026-11-18T03:00:00.000Z"),
    });
    expect(sumResellerSales).toHaveBeenNthCalledWith(2, expect.anything(), {
      from: new Date("2026-11-01T03:00:00.000Z"),
      to: new Date("2026-11-17T12:00:00.000Z"),
    });
  });
});
