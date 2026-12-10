import { describe, expect, it, vi } from "vitest";
import { hasMarketplaceCause, LABEL_NOT_READY_CAUSE } from "../errors.ts";
import { PICKUP_CONFIRMATION_CAUSE } from "./shipping.ts";
import { getShopeeShippingLabels } from "./shopee-connector.ts";
import {
  fakeShopee,
  jsonResponse,
  PARTNER_ID,
  PARTNER_KEY,
  type RecordedRequest,
} from "./testing/fake-shopee.ts";

const NOW = new Date("2026-12-08T13:00:00Z");
const STORE = { accessToken: "test-token", externalShopId: "727720655" };

interface FakeOrder {
  readonly carrier: string;
  /** What get_shipping_document_result answers until a new document is created; then READY. */
  readonly document: "READY" | "PROCESSING";
  /** The carrier picks the parcel up: Shopee wants the pickup confirmed before the label. */
  readonly pickup?: boolean;
}

function success(response: unknown) {
  return jsonResponse({ request_id: "req-1", error: "", response });
}

function parcelsOf(request: RecordedRequest): { order_sn: string }[] {
  const body = request.json;
  if (typeof body !== "object" || body === null || !("order_list" in body)) {
    return [];
  }
  const list: unknown = body.order_list;
  return Array.isArray(list)
    ? list.flatMap((item: unknown) =>
        typeof item === "object" && item !== null && "order_sn" in item
          ? [{ order_sn: String(item.order_sn) }]
          : [],
      )
    : [];
}

/** A shop whose orders each answer as `orders` says; downloads record which parcels they held. */
function shop(orders: Record<string, FakeOrder>) {
  const downloads: string[][] = [];
  const created = new Set<string>();
  const api = fakeShopee({
    "GET /api/v2/order/get_order_detail": (request) => {
      const serial = request.query.get("order_sn_list") ?? "";
      const order = orders[serial];
      return success({
        order_list: [
          {
            order_sn: serial,
            order_status: order?.pickup === true ? "READY_TO_SHIP" : "PROCESSED",
            split_up: false,
            package_list: [
              {
                package_number: `PKG${serial}`,
                logistics_status:
                  order?.pickup === true ? "LOGISTICS_READY" : "LOGISTICS_REQUEST_CREATED",
                shipping_carrier: order?.carrier,
              },
            ],
          },
        ],
      });
    },
    "GET /api/v2/logistics/get_shipping_parameter": () =>
      success({
        info_needed: { pickup: ["address_id"] },
        pickup: { address_list: [{ address_id: 1_001, city: "São Paulo" }] },
      }),
    "GET /api/v2/logistics/get_tracking_number": () => success({ tracking_number: "BR001" }),
    "POST /api/v2/logistics/get_shipping_document_parameter": (request) =>
      success({
        result_list: parcelsOf(request).map((parcel) => ({
          ...parcel,
          selectable_shipping_document_type: ["NORMAL_AIR_WAYBILL"],
        })),
      }),
    "POST /api/v2/logistics/create_shipping_document": (request) => {
      const parcels = parcelsOf(request);
      for (const parcel of parcels) {
        created.add(parcel.order_sn);
      }
      return success({ result_list: parcels });
    },
    "POST /api/v2/logistics/get_shipping_document_result": (request) =>
      success({
        result_list: parcelsOf(request).map((parcel) => ({
          ...parcel,
          package_number: `PKG${parcel.order_sn}`,
          status: created.has(parcel.order_sn)
            ? "READY"
            : (orders[parcel.order_sn]?.document ?? "PROCESSING"),
        })),
      }),
    "POST /api/v2/logistics/download_shipping_document": (request) => {
      downloads.push(parcelsOf(request).map((parcel) => parcel.order_sn));
      return new Response("%PDF-1.7\n", {
        headers: { "content-type": "application/octet-stream" },
      });
    },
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
  return { ...api, config, downloads };
}

describe("Shopee labels printed together", () => {
  it("prints the ready labels of each carrier in one file and leaves out the one still being made", async () => {
    const { config, downloads } = shop({
      AAA1: { carrier: "Shopee Xpress", document: "READY" },
      BBB2: { carrier: "Correios", document: "READY" },
      CCC3: { carrier: "Shopee Xpress", document: "READY" },
      DDD4: { carrier: "Shopee Xpress", document: "PROCESSING" },
    });

    const batch = await getShopeeShippingLabels(config, STORE, ["AAA1", "BBB2", "CCC3", "DDD4"]);

    expect(downloads).toEqual([["AAA1", "CCC3"], ["BBB2"]]);
    expect(batch.files.map((file) => file.carrier)).toEqual(["Shopee Xpress", "Correios"]);
    expect(batch.files[0]?.parcels).toEqual([
      { orderId: "AAA1", packageId: "PKGAAA1", trackingNumber: "BR001" },
      { orderId: "CCC3", packageId: "PKGCCC3", trackingNumber: "BR001" },
    ]);
    expect(batch.refused.map((item) => item.orderId)).toEqual(["DDD4"]);
    expect(hasMarketplaceCause(batch.refused[0]?.error, LABEL_NOT_READY_CAUSE)).toBe(true);
  });

  it("leaves out an order whose pickup must be confirmed, without scheduling it", async () => {
    const { config, calls } = shop({
      AAA1: { carrier: "Shopee Xpress", document: "READY" },
      PICK9: { carrier: "Shopee Xpress", document: "READY", pickup: true },
    });

    const batch = await getShopeeShippingLabels(config, STORE, ["AAA1", "PICK9"]);

    expect(batch.files.flatMap((file) => file.parcels.map((parcel) => parcel.orderId))).toEqual([
      "AAA1",
    ]);
    expect(hasMarketplaceCause(batch.refused[0]?.error, PICKUP_CONFIRMATION_CAUSE)).toBe(true);
    expect(calls.some((call) => call.path.endsWith("/ship_order"))).toBe(false);
  });

  it("asks Shopee for a new document of a stuck order when told to renew", async () => {
    const { config, downloads } = shop({
      AAA1: { carrier: "Shopee Xpress", document: "READY" },
      DDD4: { carrier: "Shopee Xpress", document: "PROCESSING" },
    });

    const batch = await getShopeeShippingLabels(config, STORE, ["AAA1", "DDD4"], {
      renewDocument: true,
    });

    expect(downloads).toEqual([["AAA1", "DDD4"]]);
    expect(batch.refused).toEqual([]);
  });

  it("names the carrier Shopee when the order does not say it", async () => {
    const { config } = shop({ AAA1: { carrier: "", document: "READY" } });

    const batch = await getShopeeShippingLabels(config, STORE, ["AAA1"]);

    expect(batch.files.map((file) => file.carrier)).toEqual(["Shopee"]);
  });
});
