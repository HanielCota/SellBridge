import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface SavedQuote {
  quoteKey: string;
  amount: number;
  readAt: Date;
}

interface StoreAccess {
  storeConnectionId: string;
  externalShopId: string;
  accessTokenEnc: string;
}

interface ProductProfile {
  categoryId: string | null;
  attributes: Record<string, string>;
  weightGrams: number | null;
}

const mocks = vi.hoisted(() => ({
  access: vi.fn<() => Promise<StoreAccess[]>>(),
  profile: vi.fn<() => Promise<ProductProfile | null>>(),
  saved: new Map<string, Map<string, { amount: number; readAt: Date }>>(),
  fetch: vi.fn<(input: string | URL | Request) => Promise<Response>>(),
  decrypt: vi.fn<(value: string) => string>((value) => `token-${value}`),
  warn: vi.fn<(event: string, fields: Record<string, unknown>) => void>(),
}));
vi.mock("@sellbridge/database/repositories", () => ({
  findMercadoLivreFeeAccess: mocks.access,
  findProductFeeProfile: mocks.profile,
  findFeeQuotes: async (_database: unknown, storeId: string, keys: readonly string[]) => {
    const store = mocks.saved.get(storeId) ?? new Map();
    return new Map(keys.flatMap((key) => (store.has(key) ? [[key, store.get(key)]] : [])));
  },
  saveFeeQuotes: async (_database: unknown, storeId: string, quotes: readonly SavedQuote[]) => {
    const store = mocks.saved.get(storeId) ?? new Map();
    for (const { quoteKey, amount, readAt } of quotes) {
      store.set(quoteKey, { amount, readAt });
    }
    mocks.saved.set(storeId, store);
  },
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/environment", () => ({
  environment: {
    ESTIMATED_MARKETPLACE_FEE_BASIS_POINTS: 1_400,
    MIN_MARGIN_PERCENT: 0,
  },
}));
vi.mock("@/lib/server/marketplaces", () => ({
  mercadoLivreApiConfig: {
    clientId: "client",
    clientSecret: "secret",
    fetchImplementation: mocks.fetch,
    retry: { retries: 0 },
  },
  tokenCipher: { decrypt: mocks.decrypt },
}));
vi.mock("@sellbridge/shared/logger", () => ({
  logger: { info: mocks.warn, warn: mocks.warn, error: mocks.warn },
}));
import { mercadoLivreShippingBands } from "@sellbridge/shared/mercado-livre-shipping";
import { readMercadoLivreRates } from "./mercado-livre-rates.server";

const greenStore = { storeConnectionId: "store-green", externalShopId: "11", accessTokenEnc: "g" };
const downStore = { storeConnectionId: "store-down", externalShopId: "33", accessTokenEnc: "d" };
const refusingStore = {
  storeConnectionId: "store-refusing",
  externalShopId: "44",
  accessTokenEnc: "r",
};
const yellowStore = {
  storeConnectionId: "store-yellow",
  externalShopId: "22",
  accessTokenEnc: "y",
};
const packaged = {
  categoryId: "MLB1234",
  attributes: {
    SELLER_PACKAGE_HEIGHT: "10",
    SELLER_PACKAGE_WIDTH: "15",
    SELLER_PACKAGE_LENGTH: "20",
    SELLER_PACKAGE_WEIGHT: "300",
  },
  weightGrams: 300,
};
const request = { productId: "product", storeIds: ["store-green", "store-yellow"] };

/** Answers like Mercado Livre: 14% for the category; shipping R$ 6,85 (green) or R$ 10 (yellow). */
function answerLikeMercadoLivre(input: string | URL | Request): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.pathname === "/sites/MLB/listing_prices") {
    return Promise.resolve(
      Response.json([
        { listing_type_id: "gold_special", sale_fee_details: { percentage_fee: 14 } },
      ]),
    );
  }
  const listCost = url.pathname === "/users/22/shipping_options/free" ? 10 : 6.85;
  return Promise.resolve(Response.json({ coverage: { all_country: { list_cost: listCost } } }));
}

function isShippingQuote(input: string | URL | Request): boolean {
  const url = new URL(input instanceof Request ? input.url : String(input));
  return url.pathname.endsWith("/shipping_options/free");
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.saved.clear();
  mocks.access.mockResolvedValue([greenStore]);
  mocks.profile.mockResolvedValue(packaged);
  mocks.fetch.mockImplementation(answerLikeMercadoLivre);
});

describe("readMercadoLivreRates", () => {
  it("reads the commission and every shipping band with the store's own account", async () => {
    const reading = await readMercadoLivreRates("tenant", request);

    expect(reading?.liveCommission).toBe(true);
    expect(reading?.liveShipping).toBe(true);
    expect(reading?.rates.commissionBasisPoints).toBe(1_400);
    expect(reading?.rates.shippingBands.map((band) => band.shippingCents)).toEqual(
      Array.from({ length: 8 }, () => 685),
    );
    expect(mocks.fetch).toHaveBeenCalledTimes(9);
    expect(mocks.decrypt).toHaveBeenCalledWith("g");
    expect(mocks.saved.get("store-green")?.size).toBe(9);
  });

  it("asks nothing again within a day", async () => {
    await readMercadoLivreRates("tenant", request);
    mocks.fetch.mockClear();

    const reading = await readMercadoLivreRates("tenant", request);

    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(reading?.liveShipping).toBe(true);
  });

  it("prices on the estimate and the published table when Mercado Livre does not answer", async () => {
    // A store of its own: the refusals it leaves rest for ten minutes in this process.
    mocks.access.mockResolvedValue([downStore]);
    mocks.fetch.mockImplementation(async () => Response.json({ message: "down" }, { status: 503 }));

    const reading = await readMercadoLivreRates("tenant", request);

    expect(reading).toEqual({
      rates: { commissionBasisPoints: 1_400, shippingBands: mercadoLivreShippingBands(300) },
      liveCommission: false,
      liveShipping: false,
      readAt: null,
      mercadoEnviosOff: false,
      incomplete: true,
    });
    expect(mocks.warn).toHaveBeenCalledWith(
      "mercado_livre.fee_quote_failed",
      expect.objectContaining({ storeConnectionId: "store-down", quote: "shipping" }),
    );
  });

  it("tells support what was asked and how Mercado Livre refused it", async () => {
    mocks.access.mockResolvedValue([
      { storeConnectionId: "store-bad-request", externalShopId: "55", accessTokenEnc: "b" },
    ]);
    mocks.fetch.mockImplementation(async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === "/sites/MLB/listing_prices") {
        return Response.json(
          { error: "bad_request", message: "invalid category", status: 400, cause: [] },
          { status: 400 },
        );
      }
      return answerLikeMercadoLivre(input);
    });

    await readMercadoLivreRates("tenant", request);

    expect(mocks.warn).toHaveBeenCalledWith(
      "mercado_livre.fee_quote_failed",
      expect.objectContaining({
        storeConnectionId: "store-bad-request",
        quote: "commission",
        asked: "commission:MLB1234",
        status: 400,
      }),
    );
  });

  it("does not ask again what Mercado Livre just refused, and asks once per value", async () => {
    mocks.access.mockResolvedValue([refusingStore]);
    mocks.fetch.mockImplementation(async () => Response.json({ message: "down" }, { status: 503 }));
    await readMercadoLivreRates("tenant", request);
    expect(mocks.fetch).toHaveBeenCalledTimes(9);
    mocks.fetch.mockClear();

    await readMercadoLivreRates("tenant", request);

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("stops asking any shipping of a store without Mercado Envios until the seller turns it on", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-06T19:00:00Z"), toFake: ["Date"] });
    mocks.access.mockResolvedValue([
      { storeConnectionId: "store-without-me2", externalShopId: "66", accessTokenEnc: "m" },
    ]);
    const shippingCalls = () => mocks.fetch.mock.calls.filter(([input]) => isShippingQuote(input));
    mocks.fetch.mockImplementation(async (input) => {
      if (isShippingQuote(input)) {
        return Response.json(
          {
            message: "user 66 does Not have me2 enabled",
            error: "bad_request",
            status: 400,
            cause: [],
          },
          { status: 400 },
        );
      }
      return answerLikeMercadoLivre(input);
    });
    const first = await readMercadoLivreRates("tenant", request);
    const askedFirst = shippingCalls().length;
    vi.setSystemTime(new Date("2026-12-06T19:30:00Z"));
    mocks.profile.mockResolvedValue({
      ...packaged,
      attributes: { ...packaged.attributes, SELLER_PACKAGE_WEIGHT: "900" },
    });

    const later = await readMercadoLivreRates("tenant", { ...request, productId: "other" });

    vi.useRealTimers();
    expect(askedFirst).toBeGreaterThan(0);
    expect(shippingCalls()).toHaveLength(askedFirst);
    expect(first?.mercadoEnviosOff).toBe(true);
    expect(later?.mercadoEnviosOff).toBe(true);
    expect(later?.liveShipping).toBe(false);
  });

  it("uses the published table for shipping when the package has no measures", async () => {
    mocks.profile.mockResolvedValue({ ...packaged, attributes: {} });

    const reading = await readMercadoLivreRates("tenant", request);

    expect(reading?.liveCommission).toBe(true);
    expect(reading?.liveShipping).toBe(false);
    expect(reading?.rates.shippingBands).toEqual(mercadoLivreShippingBands(300));
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("uses the configured commission when the product has no Mercado Livre category", async () => {
    mocks.profile.mockResolvedValue({ ...packaged, categoryId: null });

    const reading = await readMercadoLivreRates("tenant", request);

    expect(reading?.liveCommission).toBe(false);
    expect(reading?.liveShipping).toBe(true);
  });

  it("prices several stores on the costliest one", async () => {
    mocks.access.mockResolvedValue([greenStore, yellowStore]);

    const reading = await readMercadoLivreRates("tenant", request);

    expect(reading?.rates.shippingBands.every((band) => band.shippingCents === 1_000)).toBe(true);
  });

  it("prices a store whose token cannot be read on the estimate", async () => {
    mocks.decrypt.mockImplementationOnce(() => {
      throw new Error("bad ciphertext");
    });

    const reading = await readMercadoLivreRates("tenant", request);

    expect(reading?.liveCommission).toBe(false);
    expect(mocks.warn).toHaveBeenCalledWith(
      "mercado_livre.fee_rates_unavailable",
      expect.objectContaining({ storeConnectionId: "store-green" }),
    );
  });

  it("is null without a connected Mercado Livre store", async () => {
    mocks.access.mockResolvedValue([]);

    expect(await readMercadoLivreRates("tenant", request)).toBeNull();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});

function chargeCommission(percentage: number): void {
  mocks.fetch.mockImplementation(async (input) =>
    isShippingQuote(input)
      ? answerLikeMercadoLivre(input)
      : Response.json([
          { listing_type_id: "gold_special", sale_fee_details: { percentage_fee: percentage } },
        ]),
  );
}

function keepItemIn(answer: () => Response): void {
  mocks.fetch.mockImplementation(async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return url.pathname === "/items/MLB900" ? answer() : answerLikeMercadoLivre(input);
  });
}

describe("a published item's category", () => {
  const itemRequest = { ...request, itemIds: { "store-green": "MLB900" } };

  it("sets the commission of a product without a category", async () => {
    mocks.profile.mockResolvedValue({ ...packaged, categoryId: null });
    keepItemIn(() => Response.json({ category_id: "MLB777" }));

    const reading = await readMercadoLivreRates("tenant", itemRequest);

    expect(reading).toMatchObject({ liveCommission: true, incomplete: false });
    expect(mocks.saved.get("store-green")?.has("commission:MLB777")).toBe(true);
  });

  it("wins over the product's own category", async () => {
    keepItemIn(() => Response.json({ category_id: "MLB777" }));

    await readMercadoLivreRates("tenant", itemRequest);

    expect(mocks.saved.get("store-green")?.has("commission:MLB1234")).toBe(false);
  });

  it("leaves the commission a guess when unread, whatever the product's category", async () => {
    keepItemIn(() => Response.json({ message: "down" }, { status: 503 }));

    const reading = await readMercadoLivreRates("tenant", itemRequest);

    expect(reading?.liveCommission).toBe(false);
  });
});

async function checkOn(monthStart: Date, percentage: number) {
  vi.setSystemTime(new Date(monthStart.getTime() + 4 * 60 * 60 * 1000));
  chargeCommission(percentage);
  const reading = await readMercadoLivreRates("tenant", { ...request, readSince: monthStart });
  return {
    before: reading?.previousRates?.commissionBasisPoints,
    now: reading?.rates.commissionBasisPoints,
  };
}

describe("the monthly check's comparison", () => {
  const january = new Date("2027-01-01T03:00:00.000Z");
  const february = new Date("2027-02-01T03:00:00.000Z");
  const march = new Date("2027-03-01T03:00:00.000Z");

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("compares each month with the check before it", async () => {
    const first = await checkOn(january, 14);
    const second = await checkOn(february, 16);
    const third = await checkOn(march, 16);

    expect(first).toEqual({ before: 1_400, now: 1_400 });
    expect(second).toEqual({ before: 1_400, now: 1_600 });
    expect(third).toEqual({ before: 1_600, now: 1_600 });
  });

  it("still sees a rise a price screen had already read during the month", async () => {
    await checkOn(january, 14);
    vi.setSystemTime(new Date("2027-01-20T12:00:00.000Z"));
    chargeCommission(16);
    await readMercadoLivreRates("tenant", request);

    expect(await checkOn(february, 16)).toEqual({ before: 1_400, now: 1_600 });
  });

  it("compares the first check with the last answer any screen had read", async () => {
    vi.setSystemTime(new Date("2026-12-20T12:00:00.000Z"));
    await readMercadoLivreRates("tenant", request);

    expect(await checkOn(january, 16)).toEqual({ before: 1_400, now: 1_600 });
  });

  it("gives the price screens no earlier rates", async () => {
    const reading = await readMercadoLivreRates("tenant", request);

    expect(reading).not.toHaveProperty("previousRates");
  });
});
