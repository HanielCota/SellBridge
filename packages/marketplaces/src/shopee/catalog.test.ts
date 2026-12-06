import { describe, expect, it } from "vitest";
import { recommendCategory } from "./catalog.ts";
import type { ShopeeContext } from "./client.ts";
import {
  fakeShopee,
  jsonResponse,
  PARTNER_ID,
  PARTNER_KEY,
  type Responder,
} from "./testing/fake-shopee.ts";

const STORE = { accessToken: "test-token", externalShopId: "727720655" };
const TITLE = "Bolsa feminina baguete";
const NO_CATEGORY_FOUND =
  "A Shopee não encontrou uma categoria. Use um título que identifique o produto.";

function setup(routes: Record<string, Responder>) {
  const api = fakeShopee(routes);
  const context: ShopeeContext = {
    config: { partnerId: PARTNER_ID, partnerKey: PARTNER_KEY, retry: { retries: 0 } },
    fetchImplementation: api.fetchImplementation,
    now: () => new Date("2026-12-06T12:00:00Z"),
    sleep: async () => {},
  };
  return { ...api, context };
}

describe("recommendCategory", () => {
  it.each([
    ["an empty list", { request_id: "req-1", error: "", response: { category_id: [] } }],
    ["no list at all", { request_id: "req-1", error: "", response: {} }],
    ["a null list", { request_id: "req-1", error: "", response: { category_id: null } }],
    ["no response body", { request_id: "req-1", error: "" }],
  ])("asks for a clearer title when Shopee suggests %s", async (_case, body) => {
    const { context, calls } = setup({
      "GET /api/v2/product/category_recommend": () => jsonResponse(body),
    });

    const recommendation = recommendCategory(context, STORE, TITLE, "");

    await expect(recommendation).rejects.toMatchObject({ message: NO_CATEGORY_FOUND });
    expect(calls).toHaveLength(1);
  });
});
