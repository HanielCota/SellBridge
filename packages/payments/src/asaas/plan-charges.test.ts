import { describe, expect, it, vi } from "vitest";
import { isAsaasError } from "./http.ts";
import { readPlanCharges } from "./plan-charges.ts";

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
function charge(overrides: Record<string, unknown> = {}) {
  return {
    id: "pay_1",
    customer: "cus_1",
    subscription: "sub_1",
    status: "RECEIVED",
    value: 49.9,
    netValue: 48.91,
    billingType: "PIX",
    dueDate: "2026-12-05",
    paymentDate: "2026-12-03",
    confirmedDate: "2026-12-03",
    deleted: false,
    refunds: null,
    ...overrides,
  };
}

const READ = { apiKey: "key", createdSince: "2026-09-04", maxPages: 5 };

describe("readPlanCharges", () => {
  it("reads every page created since the day, in cents, with what reached the account and the day paid", async () => {
    const { urls, http } = fetchAnswering(
      json({ hasMore: true, data: [charge()] }),
      json({
        hasMore: false,
        data: [
          charge({
            id: "pay_2",
            status: "CONFIRMED",
            value: 97,
            netValue: null,
            paymentDate: null,
            confirmedDate: "2026-12-02",
          }),
        ],
      }),
    );

    const read = await readPlanCharges(http, READ);

    expect(read.complete).toBe(true);
    expect(read.charges).toEqual([
      {
        chargeId: "pay_1",
        customerId: "cus_1",
        status: "RECEIVED",
        valueCents: 4990,
        netValueCents: 4891,
        dueDate: "2026-12-05",
        paidOn: "2026-12-03",
      },
      {
        chargeId: "pay_2",
        customerId: "cus_1",
        status: "CONFIRMED",
        valueCents: 9700,
        netValueCents: null,
        dueDate: "2026-12-05",
        paidOn: "2026-12-02",
      },
    ]);
    expect(urls).toEqual([
      `${BASE_URL}/payments?dateCreated%5Bge%5D=2026-09-04&offset=0&limit=100`,
      `${BASE_URL}/payments?dateCreated%5Bge%5D=2026-09-04&offset=100&limit=100`,
    ]);
  });

  it("keeps a refunded or unpaid charge with no paid day", async () => {
    const { http } = fetchAnswering(
      json({
        hasMore: false,
        data: [
          charge({ id: "pay_r", status: "REFUNDED", paymentDate: null }),
          charge({ id: "pay_p", status: "PENDING", paymentDate: null, confirmedDate: null }),
          charge({ id: "pay_g", refunds: [{ status: "PENDING" }] }),
        ],
      }),
    );

    const read = await readPlanCharges(http, READ);

    expect(read.charges.map((item) => [item.chargeId, item.paidOn])).toEqual([
      ["pay_r", null],
      ["pay_p", null],
      ["pay_g", null],
    ]);
  });

  it("leaves out deleted charges and charges with no payer", async () => {
    const { http } = fetchAnswering(
      json({
        hasMore: false,
        data: [charge({ id: "pay_d", deleted: true }), charge({ id: "pay_n", customer: null })],
      }),
    );

    const read = await readPlanCharges(http, READ);

    expect(read.charges).toEqual([]);
  });

  it("says the read is incomplete when the page limit stops it", async () => {
    const { http } = fetchAnswering(json({ hasMore: true, data: [charge()] }));

    const read = await readPlanCharges(http, { ...READ, maxPages: 1 });

    expect(read.complete).toBe(false);
    expect(read.charges).toHaveLength(1);
  });

  it("passes Asaas's refusal on", async () => {
    const { http } = fetchAnswering(
      json({ errors: [{ code: "not_allowed_ip", description: "IP não autorizado." }] }, 403),
    );

    const failure = await readPlanCharges(http, READ).catch((error: unknown) => error);

    expect(isAsaasError(failure) && failure.status === 403).toBe(true);
  });

  it("refuses a page limit below one", async () => {
    const { http } = fetchAnswering();

    await expect(readPlanCharges(http, { ...READ, maxPages: 0 })).rejects.toThrow(RangeError);
  });

  it("refuses a creation day that is not YYYY-MM-DD", async () => {
    const { http } = fetchAnswering();

    await expect(readPlanCharges(http, { ...READ, createdSince: "04/09/2026" })).rejects.toThrow(
      RangeError,
    );
  });
});
