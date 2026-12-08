import { describe, expect, it } from "vitest";
import { hasMarketplaceCause, isRetryableError } from "../errors.ts";
import type { MarketplaceConnector } from "../types.ts";
import {
  SHOPEE_HOLIDAY_MODE_CAUSE,
  SHOPEE_PROMOTION_LOCK_CAUSE,
  SHOPEE_RESERVED_STOCK_CAUSE,
} from "./edit-locks.ts";
import { createShopeeConnector } from "./shopee-connector.ts";
import {
  fakeShopee,
  jsonResponse,
  PARTNER_ID,
  PARTNER_KEY,
  refusal,
  type Responder,
} from "./testing/fake-shopee.ts";

const STORE = { accessToken: "test-token", externalShopId: "727720655" };
const ITEM_ID = 3_000_142_341;
const EXTERNAL_ID = String(ITEM_ID);
const BUSY_MESSAGE = "Our system is taking some time to respond, please try later.";

function success(response: unknown) {
  return jsonResponse({ request_id: "req-1", error: "", response });
}

function confirmedValue() {
  return success({ failure_list: [], success_list: [{ model_id: 0 }] });
}

function setup(routes: Record<string, Responder>, retries = 0) {
  const api = fakeShopee(routes);
  const connector = createShopeeConnector({
    partnerId: PARTNER_ID,
    partnerKey: PARTNER_KEY,
    fetchImplementation: api.fetchImplementation,
    retry: { retries, sleep: async () => {} },
  });
  return { ...api, connector };
}

/** The calls that set a final value on a live item: sending one twice changes nothing more. */
const UPDATES = [
  {
    call: "update_stock",
    accepted: confirmedValue,
    send: (connector: MarketplaceConnector) =>
      connector.updateStockPrice(STORE, { externalId: EXTERNAL_ID, stock: 2 }),
  },
  {
    call: "update_price",
    accepted: confirmedValue,
    send: (connector: MarketplaceConnector) =>
      connector.updateStockPrice(STORE, { externalId: EXTERNAL_ID, priceCents: 7_590 }),
  },
  {
    call: "update_item",
    accepted: () => success({ item_id: ITEM_ID }),
    send: (connector: MarketplaceConnector) =>
      connector.updateDescription(STORE, {
        externalId: EXTERNAL_ID,
        plainText: "Mochila de viagem esportiva com bolsos internos.",
      }),
  },
];

async function failureOf(update: Promise<void>): Promise<unknown> {
  try {
    await update;
    return null;
  } catch (error) {
    return error;
  }
}

describe.each(UPDATES)(
  "Shopee $call, a call that sets a final value",
  ({ call, accepted, send }) => {
    const route = `POST /api/v2/product/${call}`;

    it("is sent again within the same call after a Shopee-side HTTP failure", async () => {
      const answers = [() => refusal("error_server", "Something wrong. Please try later.", 503)];
      const { connector, calls } = setup({ [route]: () => (answers.shift() ?? accepted)() }, 2);

      await send(connector);

      expect(calls.filter(({ path }) => path.endsWith(`/${call}`))).toHaveLength(2);
    });

    it("is sent again within the same call after the connection fails", async () => {
      const answers = [
        (): Response => {
          throw new TypeError("fetch failed");
        },
      ];
      const { connector, calls } = setup({ [route]: () => (answers.shift() ?? accepted)() }, 2);

      await send(connector);

      expect(calls.filter(({ path }) => path.endsWith(`/${call}`))).toHaveLength(2);
    });

    it.each(["error_system_busy", "product.error_system_busy", "product.error_inner"])(
      "is worth the next run when Shopee answers %s inside an HTTP 200",
      async (errorName) => {
        const { connector } = setup({ [route]: () => refusal(errorName, BUSY_MESSAGE) });

        const failure = await failureOf(send(connector));

        expect(isRetryableError(failure)).toBe(true);
      },
    );

    it("is still worth the next run once the attempts of one call run out", async () => {
      const { connector, calls } = setup(
        { [route]: () => refusal("error_server", "Something wrong. Please try later.", 503) },
        2,
      );

      const failure = await failureOf(send(connector));

      expect(isRetryableError(failure)).toBe(true);
      expect(calls.filter(({ path }) => path.endsWith(`/${call}`))).toHaveLength(3);
    });
  },
);

describe("Shopee answers that ask to try later", () => {
  it("retries a price Shopee failed to update for now", async () => {
    const { connector } = setup({
      "POST /api/v2/product/update_price": () =>
        refusal("product.error_update_price_fail", "Update price failed, please try later."),
    });

    const failure = await failureOf(
      connector.updateStockPrice(STORE, { externalId: EXTERNAL_ID, priceCents: 7_590 }),
    );

    expect(isRetryableError(failure)).toBe(true);
  });

  it("retries a description Shopee failed to update for now", async () => {
    const { connector } = setup({
      "POST /api/v2/product/update_item": () =>
        refusal("error_busi_update_item_failed", "Update item failed, please try later."),
    });

    const failure = await failureOf(
      connector.updateDescription(STORE, { externalId: EXTERNAL_ID, plainText: "Mochila azul." }),
    );

    expect(isRetryableError(failure)).toBe(true);
  });

  it.each([
    [
      "error_server",
      "The current item belong to the full FBS shop, so normal stock must be equal to 0",
    ],
    ["error_inner", "Invalid stock location ID"],
  ])("does not retry %s when its text is a final refusal", async (errorName, message) => {
    const { connector } = setup({
      "POST /api/v2/product/update_stock": () => refusal(errorName, message),
    });

    const failure = await failureOf(
      connector.updateStockPrice(STORE, { externalId: EXTERNAL_ID, stock: 2 }),
    );

    expect(isRetryableError(failure)).toBe(false);
  });
});

describe("Shopee holds the item", () => {
  it.each([
    {
      call: "update_stock",
      error: "error_cannt_edit_stock_in_promotion",
      message: "Normal_stock cannot be edited when item is under promotion.",
      cause: SHOPEE_PROMOTION_LOCK_CAUSE,
    },
    {
      call: "update_price",
      error: "product.error_in_item_promotion_item_price_lock",
      message: "Can't update price when item is under promotion.",
      cause: SHOPEE_PROMOTION_LOCK_CAUSE,
    },
    {
      call: "update_stock",
      error: "error_holiday_mode_change_stock",
      message: "Cannot change stock in holiday mode.",
      cause: SHOPEE_HOLIDAY_MODE_CAUSE,
    },
    {
      call: "update_stock",
      error: "error_auth",
      message: "Please wait for the holiday mode set then to edit item. Please try later.",
      cause: SHOPEE_HOLIDAY_MODE_CAUSE,
    },
    {
      call: "update_stock",
      error: "error_auth",
      message: "Stock should be larger than reserved stock.",
      cause: SHOPEE_RESERVED_STOCK_CAUSE,
    },
  ])(
    "names $cause and waits when $call answers $error",
    async ({ call, error, message, cause }) => {
      const { connector } = setup({
        [`POST /api/v2/product/${call}`]: () => refusal(error, message, 503),
      });

      const failure = await failureOf(
        connector.updateStockPrice(STORE, {
          externalId: EXTERNAL_ID,
          ...(call === "update_stock" ? { stock: 2 } : { priceCents: 7_590 }),
        }),
      );

      expect(hasMarketplaceCause(failure, cause)).toBe(true);
      expect(isRetryableError(failure)).toBe(false);
    },
  );
});
