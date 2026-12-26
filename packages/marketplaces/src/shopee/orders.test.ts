import { describe, expect, it, vi } from "vitest";
import { isOrderUnderReview, isReturnUnderReview } from "../errors.ts";
import type { DownloadImage } from "../tiktok-shop/image-download.ts";
import { createShopeeConnector } from "./shopee-connector.ts";
import {
  fakeShopee,
  jsonResponse,
  PARTNER_ID,
  PARTNER_KEY,
  refusal,
  type Responder,
} from "./testing/fake-shopee.ts";

const NOW = new Date("2026-12-02T13:00:00Z");
const STORE = { accessToken: "test-token", externalShopId: "727720655" };
const SERIAL = "261202E81SYYKE";
const ESCROW = "POST /api/v2/payment/get_escrow_detail_batch";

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

const paidEscrow = () =>
  success([
    {
      escrow_detail: {
        order_sn: SERIAL,
        order_income: { commission_fee: 5, cost_of_goods_sold: 95 },
      },
    },
  ]);

function networkFailure(): never {
  throw new TypeError("fetch failed");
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

describe("Shopee order value", () => {
  it("takes the escrow's discounted amount as a confirmed total", async () => {
    const { connector } = setup({ [ESCROW]: paidEscrow });

    const order = await connector.fetchOrder(STORE, SERIAL);

    expect(order.totalCents).toBe(9_500);
    expect(order.totalIsEstimate).toBe(false);
  });

  // Regression (production audit, 01/12/2026): a timed-out escrow read counted as Shopee's final
  // answer, so the sale was saved at the item prices' sum, without the bundle deal's discount.
  it("asks again instead of valuing a discounted order at full price when the escrow read fails", async () => {
    const { connector } = setup({ [ESCROW]: networkFailure });

    const reading = connector.fetchOrder(STORE, SERIAL);

    await expect(reading).rejects.toMatchObject({
      details: expect.objectContaining({ retryable: true }),
    });
  });

  it("reads the discounted total when the escrow answers after a failed attempt", async () => {
    const escrow = vi.fn<Responder>().mockImplementationOnce(networkFailure);
    escrow.mockImplementation(paidEscrow);
    const { connector } = setup({ [ESCROW]: escrow }, 1);

    const order = await connector.fetchOrder(STORE, SERIAL);

    expect(escrow).toHaveBeenCalledTimes(2);
    expect(order.totalCents).toBe(9_500);
    expect(order.totalIsEstimate).toBe(false);
  });

  it("marks the item prices' sum as an estimate when Shopee refuses the escrow for good", async () => {
    const { connector } = setup({
      [ESCROW]: () => refusal("error_param", "Escrow detail is not available."),
    });

    const order = await connector.fetchOrder(STORE, SERIAL);

    expect(order.totalCents).toBe(10_098);
    expect(order.totalIsEstimate).toBe(true);
  });
});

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
      await expect(reading).rejects.toSatisfy(
        (error) => isReturnUnderReview(error) === (status === "TO_RETURN"),
      );
    },
  );
});
