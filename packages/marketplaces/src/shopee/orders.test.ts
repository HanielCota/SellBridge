import { describe, expect, it, vi } from "vitest";
import { isOrderUnderReview } from "../errors.ts";
import type { DownloadImage } from "../tiktok-shop/image-download.ts";
import { createShopeeConnector } from "./shopee-connector.ts";
import {
  fakeShopee,
  jsonResponse,
  PARTNER_ID,
  PARTNER_KEY,
  type Responder,
} from "./testing/fake-shopee.ts";

const NOW = new Date("2026-12-02T13:00:00Z");
const STORE = { accessToken: "test-token", externalShopId: "727720655" };
const SERIAL = "261202E81SYYKE";

/** Two units of a bundle deal: R$ 100,98 at item prices, R$ 95,00 paid by the buyer. */
const DISCOUNTED_ORDER = {
  order_sn: SERIAL,
  currency: "BRL",
  order_status: "READY_TO_SHIP",
  create_time: Math.floor(NOW.getTime() / 1_000) - 3_600,
  item_list: [
    {
      item_id: 3_000_142_341,
      item_name: "Mochila",
      model_id: 0,
      model_quantity_purchased: 2,
      model_original_price: 54.95,
      model_discounted_price: 50.49,
    },
  ],
};

function success(response: unknown) {
  return jsonResponse({ request_id: "req-1", error: "", response });
}

function setup(routes: Record<string, Responder>, retries = 0) {
  const api = fakeShopee({
    "GET /api/v2/order/get_order_detail": () => success({ order_list: [DISCOUNTED_ORDER] }),
    ...routes,
  });
  const connector = createShopeeConnector({
    partnerId: PARTNER_ID,
    partnerKey: PARTNER_KEY,
    webhookUrl: "https://sellbridge.test/api/webhooks/shopee",
    fetchImplementation: api.fetchImplementation,
    now: () => NOW,
    retry: { retries, sleep: async () => undefined },
    downloadImage: vi.fn<DownloadImage>(),
  });
  return { ...api, connector };
}

describe("Shopee order under a cancellation or return review", () => {
  it.each(["IN_CANCEL", "TO_RETURN"])(
    "tells the caller that %s keeps the last state",
    async (status) => {
      const { connector } = setup({
        "GET /api/v2/order/get_order_detail": () =>
          success({ order_list: [{ ...DISCOUNTED_ORDER, order_status: status }] }),
      });

      const reading = connector.fetchOrder(STORE, SERIAL);

      await expect(reading).rejects.toSatisfy(isOrderUnderReview);
    },
  );
});
