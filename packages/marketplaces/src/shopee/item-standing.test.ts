import { describe, expect, it, vi } from "vitest";
import { readShopeeItemStanding } from "./shopee-connector.ts";
import {
  fakeShopee,
  jsonResponse,
  PARTNER_ID,
  PARTNER_KEY,
  refusal,
  type Responder,
} from "./testing/fake-shopee.ts";

const STORE = { accessToken: "test-token", externalShopId: "727720655" };
const ITEM_ID = 58_224_891_198;
const STATUS_PATH = "GET /api/v2/product/get_item_base_info";
const SEARCH_PATH = "GET /api/v2/product/search_item";

function success(response: unknown) {
  return jsonResponse({ request_id: "req-1", error: "", response });
}

function itemStatus(status: string) {
  return success({ item_list: [{ item_id: ITEM_ID, item_status: status }] });
}

function setup(routes: Record<string, Responder>) {
  const api = fakeShopee(routes);
  const config = {
    partnerId: PARTNER_ID,
    partnerKey: PARTNER_KEY,
    webhookUrl: "https://sellbridge.test/api/webhooks/shopee",
    fetchImplementation: api.fetchImplementation,
    now: () => new Date("2026-12-26T13:00:00Z"),
    sleep: vi.fn<(milliseconds: number) => Promise<void>>(async () => {}),
    retry: { retries: 0 },
  };
  return { ...api, config };
}

describe("readShopeeItemStanding", () => {
  it.each([
    ["NORMAL", "selling"],
    ["UNLIST", "hidden"],
    ["REVIEWING", "hidden"],
    ["BANNED", "banned"],
    ["SELLER_DELETE", "gone"],
    ["SHOPEE_DELETE", "gone"],
  ])("reads the status %s as %s", async (status, standing) => {
    const { config } = setup({ [STATUS_PATH]: () => itemStatus(status) });

    const read = await readShopeeItemStanding(config, STORE, {
      externalId: `${ITEM_ID}:238819329690`,
    });

    expect(read).toBe(standing);
  });

  it("reads an item Shopee does not know as gone", async () => {
    const { config } = setup({
      [STATUS_PATH]: () => refusal("product.error_item_not_found", "Product not found", 400),
    });

    const read = await readShopeeItemStanding(config, STORE, { externalId: String(ITEM_ID) });

    expect(read).toBe("gone");
  });

  it("throws when Shopee refuses the reading instead of calling the item gone", async () => {
    const { config } = setup({ [STATUS_PATH]: () => refusal("error_server", "System error", 500) });

    const read = readShopeeItemStanding(config, STORE, { externalId: String(ITEM_ID) });

    await expect(read).rejects.toThrow("A Shopee não respondeu");
  });

  it("finds an item whose code never came back by its publication key", async () => {
    const { config, calls } = setup({
      [SEARCH_PATH]: () => success({ item_id_list: [ITEM_ID], total_count: 1 }),
      [STATUS_PATH]: () => itemStatus("UNLIST"),
    });

    const read = await readShopeeItemStanding(config, STORE, { publicationKey: "group-1" });

    expect(read).toBe("hidden");
    expect(calls.map(({ path }) => path)).toEqual([
      "/api/v2/product/search_item",
      "/api/v2/product/get_item_base_info",
    ]);
  });

  it("reads a publication Shopee never created as gone", async () => {
    const { config } = setup({
      [SEARCH_PATH]: () => success({ item_id_list: [], total_count: 0 }),
    });

    const read = await readShopeeItemStanding(config, STORE, { publicationKey: "group-1" });

    expect(read).toBe("gone");
  });
});
