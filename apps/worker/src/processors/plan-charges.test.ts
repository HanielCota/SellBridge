import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listCustomers:
    vi.fn<(...input: unknown[]) => Promise<{ tenantId: string; customerId: string }[]>>(),
  saveCharges:
    vi.fn<(database: unknown, rows: readonly Record<string, unknown>[]) => Promise<void>>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  listBillingCustomers: mocks.listCustomers,
  savePlanCharges: mocks.saveCharges,
}));

import { createDatabase } from "@sellbridge/database/client";
import { createPlanChargesProcessor } from "./plan-charges.ts";

// Never connected: every database call in these tests is a mock.
const database = createDatabase("postgres://unused:unused@localhost:1/unused");
const settings = {
  apiUrl: "https://asaas.test/v3",
  apiKey: "platform-key",
  walletId: "wallet_sellbridge",
  webhookToken: "t".repeat(40),
};
const NOW = new Date("2026-12-03T12:00:00Z");

function charge(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    customer: "cus_reseller",
    subscription: "sub_1",
    status: "RECEIVED",
    value: 49.9,
    netValue: 48.91,
    dueDate: "2026-12-05",
    paymentDate: "2026-12-03",
    confirmedDate: "2026-12-03",
    deleted: false,
    ...overrides,
  };
}

function asaasAnswering(pages: { hasMore: boolean; data: unknown[] }[]) {
  const urls: string[] = [];
  const fetchImplementation = vi.fn<(input: string) => Promise<Response>>(async (input) => {
    urls.push(input);
    const page = pages.shift();
    if (page === undefined) {
      throw new Error(`unexpected call to ${input}`);
    }
    return Response.json(page);
  });
  return { urls, fetchImplementation };
}

function savedRows(): Record<string, unknown>[] {
  return mocks.saveCharges.mock.calls.flatMap((call) => [...call[1]]);
}

beforeEach(() => {
  mocks.listCustomers.mockReset();
  mocks.saveCharges.mockReset();
  mocks.listCustomers.mockResolvedValue([{ tenantId: "tenant-1", customerId: "cus_reseller" }]);
  mocks.saveCharges.mockResolvedValue();
});

describe("plan charges job", () => {
  it("does nothing while Asaas is off", async () => {
    const process = createPlanChargesProcessor({ database, settings: null });

    const round = await process();

    expect(round).toBeNull();
    expect(mocks.saveCharges).not.toHaveBeenCalled();
  });

  it("stores the resellers' charges of the last 90 days and skips other payers", async () => {
    const { urls, fetchImplementation } = asaasAnswering([
      {
        hasMore: false,
        data: [charge("pay_1"), charge("pay_other", { customer: "cus_someone_else" })],
      },
    ]);
    const process = createPlanChargesProcessor({
      database,
      settings,
      fetchImplementation,
      now: () => NOW,
    });

    const round = await process();

    expect(round).toEqual({ chargesRead: 2, complete: true, saved: 1 });
    expect(urls[0]).toContain("dateCreated%5Bge%5D=2026-09-04");
    expect(savedRows()).toEqual([
      {
        chargeId: "pay_1",
        tenantId: "tenant-1",
        status: "RECEIVED",
        valueCents: 4990,
        netValueCents: 4891,
        dueDate: "2026-12-05",
        paidOn: "2026-12-03",
        readAt: NOW,
      },
    ]);
  });

  it("stores a refunded charge with no paid day, so it leaves the revenue", async () => {
    const { fetchImplementation } = asaasAnswering([
      { hasMore: false, data: [charge("pay_1", { status: "REFUNDED", paymentDate: null })] },
    ]);
    const process = createPlanChargesProcessor({
      database,
      settings,
      fetchImplementation,
      now: () => NOW,
    });

    await process();

    expect(savedRows()).toEqual([expect.objectContaining({ chargeId: "pay_1", paidOn: null })]);
  });

  it("keeps what it read when the page limit stops it", async () => {
    const pages = Array.from({ length: 20 }, (_, index) => ({
      hasMore: true,
      data: [charge(`pay_${index}`)],
    }));
    const { fetchImplementation } = asaasAnswering(pages);
    const process = createPlanChargesProcessor({
      database,
      settings,
      fetchImplementation,
      now: () => NOW,
    });

    const round = await process();

    expect(round).toEqual({ chargesRead: 20, complete: false, saved: 20 });
  });
});
