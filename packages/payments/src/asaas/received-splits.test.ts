import { describe, expect, it, vi } from "vitest";
import { isAsaasError } from "./http.ts";
import { readReceivedSplits } from "./received-splits.ts";

const BASE_URL = "https://asaas.test/v3";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fetchAnswering(...responses: Response[]) {
  const urls: string[] = [];
  const fetchImplementation = vi.fn<(url: string) => Promise<Response>>(async (url) => {
    urls.push(url);
    const next = responses.shift();
    if (next === undefined) {
      throw new Error(`unexpected call to ${url}`);
    }
    return next;
  });
  return { urls, http: { fetchImplementation, baseUrl: BASE_URL } };
}

/** Shaped like the sandbox answer of 03/12/2026. */
function split(overrides: Record<string, unknown> = {}) {
  return {
    id: "split-1",
    walletId: "wallet-sellbridge",
    fixedValue: 4,
    percentualValue: null,
    totalValue: 4,
    cancellationReason: null,
    status: "AWAITING_CREDIT",
    externalReference: null,
    description: null,
    originAccountId: "origin",
    destinationAccountId: "destination",
    creditDate: null,
    payment: {
      id: "pay_1",
      confirmedDate: "2026-12-03",
      invoiceNumber: "1",
      externalReference: null,
    },
    ...overrides,
  };
}

describe("readReceivedSplits", () => {
  it("reads every page until Asaas says there is no more, in cents", async () => {
    const { urls, http } = fetchAnswering(
      json({ hasMore: true, data: [split()] }),
      json({
        hasMore: false,
        data: [
          split({
            id: "split-2",
            status: "CANCELLED",
            cancellationReason: "PAYMENT_RECEIVED_IN_CASH",
            totalValue: 3.2,
            payment: { id: "pay_2", confirmedDate: null },
          }),
        ],
      }),
    );

    const read = await readReceivedSplits(http, { apiKey: "key", maxPages: 5 });

    expect(read.complete).toBe(true);
    expect(read.splits).toEqual([
      {
        splitId: "split-1",
        paymentId: "pay_1",
        status: "AWAITING_CREDIT",
        cancellationReason: null,
        totalValueCents: 400,
        creditDate: null,
      },
      {
        splitId: "split-2",
        paymentId: "pay_2",
        status: "CANCELLED",
        cancellationReason: "PAYMENT_RECEIVED_IN_CASH",
        totalValueCents: 320,
        creditDate: null,
      },
    ]);
    expect(urls).toEqual([
      `${BASE_URL}/payments/splits/received?offset=0&limit=100`,
      `${BASE_URL}/payments/splits/received?offset=100&limit=100`,
    ]);
  });

  it("says the read is incomplete when the page limit stops it", async () => {
    const { http } = fetchAnswering(json({ hasMore: true, data: [split()] }));

    const read = await readReceivedSplits(http, { apiKey: "key", maxPages: 1 });

    expect(read.complete).toBe(false);
    expect(read.splits).toHaveLength(1);
  });

  it("skips a split that names no charge", async () => {
    const { http } = fetchAnswering(json({ hasMore: false, data: [split({ payment: null })] }));

    const read = await readReceivedSplits(http, { apiKey: "key", maxPages: 1 });

    expect(read.splits).toEqual([]);
  });

  it("passes Asaas's refusal on", async () => {
    const { http } = fetchAnswering(
      json({ errors: [{ code: "not_allowed_ip", description: "IP não autorizado." }] }, 403),
    );

    const failure = await readReceivedSplits(http, { apiKey: "key", maxPages: 1 }).catch(
      (error: unknown) => error,
    );

    expect(isAsaasError(failure) && failure.status === 403).toBe(true);
  });

  it("refuses a page limit below one", async () => {
    const { http } = fetchAnswering();

    await expect(readReceivedSplits(http, { apiKey: "key", maxPages: 0 })).rejects.toThrow(
      RangeError,
    );
  });
});
