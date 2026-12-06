import { describe, expect, it, vi } from "vitest";
import { getShopeeShippingLabel, readShopeePickupOptions } from "./shopee-connector.ts";
import {
  fakeShopee,
  jsonResponse,
  PARTNER_ID,
  PARTNER_KEY,
  type Responder,
} from "./testing/fake-shopee.ts";

const NOW = new Date("2026-12-06T13:00:00Z");
const STORE = { accessToken: "test-token", externalShopId: "727720655" };
const SERIAL = "261206E81SYYKE";
const PACKAGE = "60489687088750";
const PARCEL = { order_sn: SERIAL, package_number: PACKAGE };

function success(response: unknown) {
  return jsonResponse({ request_id: "req-1", error: "", response });
}

function orderDetail(status: string, logisticsStatus = "LOGISTICS_READY") {
  return success({
    order_list: [
      {
        order_sn: SERIAL,
        order_status: status,
        split_up: false,
        package_list: [{ package_number: PACKAGE, logistics_status: logisticsStatus }],
      },
    ],
  });
}

function retryShip() {
  return orderDetail("RETRY_SHIP", "LOGISTICS_PICKUP_RETRY");
}

function pdf() {
  return new Response("%PDF-1.7\n", { headers: { "content-type": "application/octet-stream" } });
}

/** An order whose drop-off is arranged and whose document is ready, unless a route says otherwise. */
function setup(routes: Record<string, Responder>) {
  const api = fakeShopee({
    "GET /api/v2/order/get_order_detail": () => orderDetail("READY_TO_SHIP"),
    "GET /api/v2/logistics/get_shipping_parameter": () => success({ info_needed: { dropoff: [] } }),
    "POST /api/v2/logistics/ship_order": () => jsonResponse({ request_id: "req-ship", error: "" }),
    "POST /api/v2/logistics/get_shipping_document_result": () =>
      success({ result_list: [{ ...PARCEL, status: "READY" }] }),
    "POST /api/v2/logistics/download_shipping_document": pdf,
    ...routes,
  });
  const config = {
    partnerId: PARTNER_ID,
    partnerKey: PARTNER_KEY,
    webhookUrl: "https://sellbridge.test/api/webhooks/shopee",
    fetchImplementation: api.fetchImplementation,
    now: () => NOW,
    sleep: vi.fn<(milliseconds: number) => Promise<void>>(async () => {}),
    retry: { retries: 0 },
  };
  return { ...api, config };
}

describe("Shopee label of an order whose pickup failed", () => {
  it("arranges the shipment again and downloads the label", async () => {
    const { config, calls } = setup({ "GET /api/v2/order/get_order_detail": retryShip });

    const label = await getShopeeShippingLabel(config, STORE, SERIAL);

    expect(Buffer.from(label.bytes).toString()).toBe("%PDF-1.7\n");
    expect(calls.find((call) => call.path.endsWith("/ship_order"))?.json).toEqual({
      order_sn: SERIAL,
      dropoff: {},
    });
  });

  it("offers the pickup addresses again", async () => {
    const { config } = setup({
      "GET /api/v2/order/get_order_detail": retryShip,
      "GET /api/v2/logistics/get_shipping_parameter": () =>
        success({
          info_needed: { pickup: ["address_id"] },
          pickup: { address_list: [{ address_id: 1_001, city: "São Paulo" }] },
        }),
    });

    const options = await readShopeePickupOptions(config, STORE, SERIAL);

    expect(options).toMatchObject({ kind: "pickup", addresses: [{ addressId: 1_001 }] });
  });
});
