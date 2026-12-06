import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "@sellbridge/shared/logger";
import { hasMarketplaceCause } from "../errors.ts";
import { SHOPEE_PROMOTION_LOCK_CAUSE, SHOPEE_RESERVED_STOCK_CAUSE } from "./edit-locks.ts";
import { failedReasons, failedReasonsOfBody } from "./failure-list.ts";
import { createShopeeConnector } from "./shopee-connector.ts";
import {
  fakeShopee,
  jsonResponse,
  PARTNER_ID,
  PARTNER_KEY,
  type Responder,
} from "./testing/fake-shopee.ts";

const STORE = { accessToken: "test-token", externalShopId: "727720655" };
const ITEM_ID = 3_000_142_341;
const UNCONFIRMED_STOCK =
  "A Shopee não confirmou a atualização de estoque. Confira o anúncio na Central do Vendedor.";

function success(response: unknown) {
  return jsonResponse({ request_id: "req-1", error: "", response });
}

function setup(routes: Record<string, Responder>) {
  const api = fakeShopee(routes);
  const connector = createShopeeConnector({
    partnerId: PARTNER_ID,
    partnerKey: PARTNER_KEY,
    fetchImplementation: api.fetchImplementation,
    retry: { retries: 0 },
    sleep: async () => {},
  });
  return { ...api, connector };
}

async function failureOf(action: Promise<unknown>): Promise<unknown> {
  try {
    await action;
    return null;
  } catch (error) {
    return error;
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("failedReasons", () => {
  it("reads Shopee's reason of each refused row", () => {
    const reasons = failedReasons([
      { model_id: 0, failed_reason: "Stock should be larger than reserved stock." },
      { item_id: 1, failed_reason: "Can't unlist item when item is under promotion" },
    ]);

    expect(reasons).toEqual([
      "Stock should be larger than reserved stock.",
      "Can't unlist item when item is under promotion",
    ]);
  });

  it("leaves out a row that carries no reason", () => {
    expect(failedReasons([{ model_id: 0 }, null, "text"])).toEqual([]);
  });

  it.each([null, undefined, []])("reads no reason from %s", (failureList) => {
    expect(failedReasons(failureList)).toEqual([]);
  });

  it("cuts a long reason and joins its lines, so it fits one log entry", () => {
    const [reason] = failedReasons([{ failed_reason: `first\nsecond ${"x".repeat(400)}` }]);

    expect(reason).toHaveLength(300);
    expect(reason?.startsWith("first second x")).toBe(true);
  });

  it("keeps the first ten reasons of a long list", () => {
    const rows = Array.from({ length: 12 }, (_, index) => ({ failed_reason: `reason ${index}` }));

    expect(failedReasons(rows)).toHaveLength(10);
  });
});

describe("failedReasonsOfBody", () => {
  it("reads the reasons of a refused answer that carries a failure_list", () => {
    const body = {
      error: "product.error_busi",
      response: { failure_list: [{ failed_reason: "x" }] },
    };

    expect(failedReasonsOfBody(body)).toEqual(["x"]);
  });

  it.each([null, "text", {}, { response: {} }, { response: { failure_list: "none" } }])(
    "reads no reason from %j",
    (body) => {
      expect(failedReasonsOfBody(body)).toEqual([]);
    },
  );
});

describe("a change Shopee answered without an error but did not make", () => {
  it("logs why Shopee refused a stock update and names the lock, keeping the reseller's text", async () => {
    const warn = vi.spyOn(logger, "warn");
    const { connector } = setup({
      "POST /api/v2/product/update_stock": () =>
        success({
          failure_list: [
            { model_id: 0, failed_reason: "Stock should be larger than reserved stock." },
          ],
          success_list: [],
        }),
    });

    const failure = await failureOf(
      connector.updateStockPrice(STORE, { externalId: String(ITEM_ID), stock: 0 }),
    );

    expect(warn).toHaveBeenCalledWith("shopee.change_unconfirmed", {
      path: "/api/v2/product/update_stock",
      itemId: ITEM_ID,
      failedReasons: ["Stock should be larger than reserved stock."],
    });
    expect(failure).toHaveProperty("message", UNCONFIRMED_STOCK);
    expect(hasMarketplaceCause(failure, SHOPEE_RESERVED_STOCK_CAUSE)).toBe(true);
  });

  it("logs a price update Shopee confirmed for no row, even without a reason", async () => {
    const warn = vi.spyOn(logger, "warn");
    const { connector } = setup({
      "POST /api/v2/product/update_price": () => success({ failure_list: [], success_list: [] }),
    });

    await failureOf(
      connector.updateStockPrice(STORE, { externalId: String(ITEM_ID), priceCents: 7_590 }),
    );

    expect(warn).toHaveBeenCalledWith("shopee.change_unconfirmed", {
      path: "/api/v2/product/update_price",
      itemId: ITEM_ID,
      failedReasons: [],
    });
  });

  it("logs why Shopee did not activate a listing with variations", async () => {
    const warn = vi.spyOn(logger, "warn");
    const models = [
      { targetId: "first", color: "Azul", size: null, priceCents: 10990, stock: 3 },
      { targetId: "second", color: "Rosa", size: null, priceCents: 10990, stock: 2 },
    ];
    const { connector } = setup({
      "GET /api/v2/product/get_item_base_info": () =>
        success({ item_list: [{ item_id: ITEM_ID, item_status: "UNLIST" }] }),
      "GET /api/v2/product/get_model_list": () =>
        success({
          tier_variation: [{ name: "Cor", option_list: [{ option: "Azul" }, { option: "Rosa" }] }],
          model: models.map(({ targetId }, index) => ({
            model_id: 70 + index,
            model_sku: `SB-${targetId}`,
            tier_index: [index],
          })),
        }),
      "POST /api/v2/product/unlist_item": () =>
        success({
          failure_list: [
            { item_id: ITEM_ID, failed_reason: "Can't unlist item when item is under promotion" },
          ],
        }),
    });

    const failure = await failureOf(
      connector.publishShopeeModels?.(
        STORE,
        {
          idempotencyKey: "target-123",
          title: "Mochila de viagem azul",
          description: "Mochila de viagem esportiva com bolsos internos.",
          priceCents: 10_990,
          sku: "MOCHILA-AZUL",
          stock: 3,
          imageUrls: [],
        },
        models,
        {
          creationStartedAt: null,
          beforeCreate: async () => {},
          creationRejected: async () => {},
          creationAbsent: async () => {},
          knownItemId: String(ITEM_ID),
          variationsStarted: true,
          beforeInitVariations: async () => {},
          variationsRejected: async () => {},
          recordModels: async () => {},
        },
      ) ?? Promise.resolve(),
    );

    expect(warn).toHaveBeenCalledWith("shopee.change_unconfirmed", {
      path: "/api/v2/product/unlist_item",
      itemId: ITEM_ID,
      failedReasons: ["Can't unlist item when item is under promotion"],
    });
    expect(hasMarketplaceCause(failure, SHOPEE_PROMOTION_LOCK_CAUSE)).toBe(true);
  });

  it("adds the reasons of a refused batch to the refusal log", async () => {
    const warn = vi.spyOn(logger, "warn");
    const { connector } = setup({
      "POST /api/v2/product/update_stock": () =>
        jsonResponse({
          request_id: "req-2",
          error: "product.error_busi_update_stock_failed",
          message: "Update stock failed, please check failure_list for detailed reason",
          response: { failure_list: [{ model_id: 0, failed_reason: "Cannot change stock." }] },
        }),
    });

    await failureOf(connector.updateStockPrice(STORE, { externalId: String(ITEM_ID), stock: 2 }));

    expect(warn).toHaveBeenCalledWith(
      "shopee.refused",
      expect.objectContaining({
        path: "/api/v2/product/update_stock",
        error: "product.error_busi_update_stock_failed",
        failedReasons: ["Cannot change stock."],
      }),
    );
  });
});
