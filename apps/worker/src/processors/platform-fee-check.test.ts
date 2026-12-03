import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listCandidates: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
  saveChecks:
    vi.fn<(database: unknown, rows: readonly Record<string, unknown>[]) => Promise<void>>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  listFeeCheckCandidates: mocks.listCandidates,
  saveFeeChecks: mocks.saveChecks,
}));

import { createDatabase } from "@sellbridge/database/client";
import { problemsLoggedBy } from "@sellbridge/shared/problem-capture-testing";
import { createPlatformFeeCheckProcessor } from "./platform-fee-check.ts";

// Never connected: every database call in these tests is a mock.
const database = createDatabase("postgres://unused:unused@localhost:1/unused");
const settings = {
  apiUrl: "https://asaas.test/v3",
  apiKey: "platform-key",
  walletId: "wallet_sellbridge",
  webhookToken: "t".repeat(40),
};
const NOW = new Date("2026-12-03T12:00:00Z");
const PAID_BEFORE = new Date("2026-12-02T12:00:00Z");

function candidate(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    supplierId: "supplier-1",
    status: "approved",
    platformFeeCents: 400,
    providerPaymentId: `pay_${id}`,
    paidAt: PAID_BEFORE,
    current: null,
    ...overrides,
  };
}

/** Shaped like Asaas's sandbox answer of 03/12/2026. */
function split(paymentId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `split_${paymentId}`,
    walletId: "wallet_sellbridge",
    totalValue: 4,
    status: "DONE",
    cancellationReason: null,
    creditDate: "2026-12-02",
    payment: { id: paymentId },
    ...overrides,
  };
}

function asaasAnswering(pages: { hasMore: boolean; data: unknown[] }[]) {
  return vi.fn<(input: string) => Promise<Response>>(async (input) => {
    const page = pages.shift();
    if (page === undefined) {
      throw new Error(`unexpected call to ${input}`);
    }
    return Response.json(page);
  });
}

function savedRows(): Record<string, unknown>[] {
  return mocks.saveChecks.mock.calls.flatMap((call) => [...call[1]]);
}

function processorWith(fetchImplementation: (input: string) => Promise<Response>) {
  return createPlatformFeeCheckProcessor({
    database,
    settings,
    fetchImplementation,
    now: () => NOW,
  });
}

beforeEach(() => {
  mocks.listCandidates.mockReset();
  mocks.saveChecks.mockReset();
  mocks.saveChecks.mockResolvedValue();
});

describe("platform fee check", () => {
  it("does nothing while Asaas is off", async () => {
    const processor = createPlatformFeeCheckProcessor({ database, settings: null });

    const round = await processor();

    expect(round).toBeNull();
    expect(mocks.listCandidates).not.toHaveBeenCalled();
  });

  it("records each paid parcel's share matched to its split by the charge id", async () => {
    mocks.listCandidates.mockResolvedValueOnce([candidate("a"), candidate("b")]);
    const processor = processorWith(
      asaasAnswering([
        { hasMore: false, data: [split("pay_a"), split("pay_b", { status: "AWAITING_CREDIT" })] },
      ]),
    );

    const round = await processor();

    expect(round).toEqual({ splitsRead: 2, complete: true, checked: 2, changed: 2, flagged: 0 });
    expect(savedRows()).toEqual([
      expect.objectContaining({
        shipmentPaymentId: "a",
        verdict: "received",
        receivedFeeCents: 400,
        flaggedAt: null,
        foundAt: NOW,
      }),
      expect.objectContaining({ shipmentPaymentId: "b", verdict: "awaiting" }),
    ]);
  });

  it("sends a charge confirmed as cash to Problemas with what to do", async () => {
    mocks.listCandidates.mockResolvedValueOnce([candidate("cash")]);
    const processor = processorWith(
      asaasAnswering([
        {
          hasMore: false,
          data: [
            split("pay_cash", {
              status: "CANCELLED",
              cancellationReason: "PAYMENT_RECEIVED_IN_CASH",
            }),
          ],
        },
      ]),
    );

    const problems = await problemsLoggedBy(processor);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      event: "asaas.payment_fee_mismatch",
      area: "payments",
      message: expect.stringContaining("recebida em dinheiro"),
      context: expect.objectContaining({ problemKey: "cash", verdict: "cash" }),
    });
    expect(savedRows()).toEqual([expect.objectContaining({ verdict: "cash", flaggedAt: NOW })]);
  });

  it("calls a paid parcel without a split missing once the whole list was read", async () => {
    mocks.listCandidates.mockResolvedValueOnce([candidate("lost")]);
    const processor = processorWith(asaasAnswering([{ hasMore: false, data: [] }]));

    const problems = await problemsLoggedBy(processor);

    expect(problems.map((problem) => problem.event)).toEqual(["asaas.payment_fee_mismatch"]);
    expect(savedRows()).toEqual([expect.objectContaining({ verdict: "missing" })]);
  });

  it("does not report the same problem again on the next round", async () => {
    const flaggedAt = new Date("2026-12-03T11:00:00Z");
    mocks.listCandidates.mockResolvedValueOnce([
      candidate("lost", {
        current: {
          verdict: "missing",
          asaasSplitId: null,
          splitStatus: null,
          splitCancellationReason: null,
          receivedFeeCents: null,
          splitCreditDate: null,
          flaggedAt,
        },
      }),
    ]);
    const processor = processorWith(asaasAnswering([{ hasMore: false, data: [] }]));

    const problems = await problemsLoggedBy(processor);

    expect(problems).toEqual([]);
    expect(savedRows()).toEqual([]);
  });

  it("leaves a parcel without a split unjudged when the list was cut short", async () => {
    mocks.listCandidates.mockResolvedValueOnce([candidate("lost"), candidate("a")]);
    const pages = Array.from({ length: 100 }, (_, index) => ({
      hasMore: true,
      data: index === 0 ? [split("pay_a")] : [],
    }));
    const processor = processorWith(asaasAnswering(pages));

    const problems = await problemsLoggedBy(processor);

    expect(problems.map((problem) => problem.event)).toEqual([
      "asaas.payment_fee_check_incomplete",
    ]);
    expect(savedRows()).toEqual([expect.objectContaining({ shipmentPaymentId: "a" })]);
  });

  it("waits a round for a parcel paid after the list was read", async () => {
    mocks.listCandidates.mockResolvedValueOnce([
      candidate("fresh", { paidAt: new Date(NOW.getTime() + 1000) }),
    ]);
    const processor = processorWith(asaasAnswering([{ hasMore: false, data: [] }]));

    const round = await processor();

    expect(round?.checked).toBe(0);
    expect(savedRows()).toEqual([]);
  });

  it("reads the parcels page by page until a short page", async () => {
    const fullPage = Array.from({ length: 500 }, (_, index) =>
      candidate(`p${index}`, { platformFeeCents: 0 }),
    );
    mocks.listCandidates.mockResolvedValueOnce(fullPage).mockResolvedValueOnce([candidate("last")]);
    const processor = processorWith(
      asaasAnswering([{ hasMore: false, data: [split("pay_last")] }]),
    );

    await processor();

    expect(mocks.listCandidates).toHaveBeenNthCalledWith(2, database, {
      afterId: "p499",
      limit: 500,
    });
  });
});
