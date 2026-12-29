import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "@sellbridge/shared/logger";
import {
  hasMarketplaceCause,
  isRetryableError,
  LABEL_NOT_READY_CAUSE,
  LABEL_WAIT_STEP_CAUSES,
  marketplaceIssues,
} from "../errors.ts";
import {
  getShopeeShippingLabel,
  readShopeeParcelStage,
  readShopeePickupOptions,
  readShopeeTrackingNumber,
} from "./shopee-connector.ts";
import {
  fakeShopee,
  jsonResponse,
  PARTNER_ID,
  PARTNER_KEY,
  refusal,
  type Responder,
} from "./testing/fake-shopee.ts";

const NOW = new Date("2026-12-06T13:00:00Z");
const STORE = { accessToken: "test-token", externalShopId: "727720655" };
const SERIAL = "261206E81SYYKE";
const PACKAGE = "60489687088750";
const PARCEL = { order_sn: SERIAL, package_number: PACKAGE };
const TRY_LATER = "System error, please try again later.";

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
    "GET /api/v2/logistics/get_tracking_number": () => success({ tracking_number: "BR001" }),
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

async function labelFailure(routes: Record<string, Responder>) {
  const { config } = setup(routes);
  return getShopeeShippingLabel(config, STORE, SERIAL).catch((failure: unknown) => failure);
}

describe("Shopee label while Shopee asks to try again later", () => {
  it.each(["logistics.error_param", "error_param", "logistics.error_other", "error_other"])(
    "keeps the label waiting when arranging the shipment answers %s with a system error",
    async (code) => {
      const error = await labelFailure({
        "POST /api/v2/logistics/ship_order": () => refusal(code, TRY_LATER),
      });

      expect(hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE)).toBe(true);
      expect(error).toMatchObject({ details: { retryable: true } });
    },
  );

  it.each([
    ["logistics.error_param", "Buyer address is not exist."],
    ["logistics.error_other", "Can not support pick up address."],
  ])("keeps the refusal final when %s names a problem with the order", async (code, message) => {
    const error = await labelFailure({
      "POST /api/v2/logistics/ship_order": () => refusal(code, message),
    });

    expect(hasMarketplaceCause(error, code)).toBe(true);
    expect(hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE)).toBe(false);
  });

  it.each([
    "logistics.package_print_failed",
    "package_print_failed",
    "logistics.error_network",
    "error_network",
  ])("keeps the label waiting when the download answers %s", async (code) => {
    const error = await labelFailure({
      "GET /api/v2/order/get_order_detail": () => orderDetail("PROCESSED"),
      "POST /api/v2/logistics/download_shipping_document": () =>
        refusal(code, "Some package failed to print, please try again later. Detail: busy"),
    });

    expect(hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE)).toBe(true);
    expect(error).toMatchObject({ details: { retryable: true } });
  });

  it("keeps a network failure final when it comes from arranging the shipment", async () => {
    const error = await labelFailure({
      "POST /api/v2/logistics/ship_order": () => refusal("error_network", "Inner http call failed"),
    });

    expect(hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE)).toBe(false);
  });
});

describe("Shopee pickup offered next to a drop-off", () => {
  it("offers the pickup addresses when Shopee also lists a drop-off without branches", async () => {
    const { config } = setup({
      "GET /api/v2/logistics/get_shipping_parameter": () =>
        success({
          info_needed: { dropoff: [], pickup: ["address_id", "pickup_time_id"] },
          dropoff: { branch_list: null },
          pickup: {
            address_list: [
              {
                address_id: 1_001,
                city: "São Paulo",
                time_slot_list: [{ pickup_time_id: "slot-1", date: 1_795_000_000 }],
              },
            ],
          },
        }),
    });

    const options = await readShopeePickupOptions(config, STORE, SERIAL);

    expect(options).toMatchObject({ kind: "pickup", addresses: [{ addressId: 1_001 }] });
  });
});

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

/** Shopee's answers until the document exists: then each status check returns the next one. */
function newDocument(statuses: readonly Record<string, string>[]) {
  let created = false;
  let check = 0;
  return {
    "GET /api/v2/order/get_order_detail": () =>
      orderDetail("PROCESSED", "LOGISTICS_REQUEST_CREATED"),
    "GET /api/v2/logistics/get_tracking_number": () => success({ tracking_number: "BR001" }),
    "POST /api/v2/logistics/get_shipping_document_parameter": () =>
      success({
        result_list: [{ ...PARCEL, selectable_shipping_document_type: ["NORMAL_AIR_WAYBILL"] }],
      }),
    "POST /api/v2/logistics/create_shipping_document": () => {
      created = true;
      return success({ result_list: [PARCEL] });
    },
    "POST /api/v2/logistics/get_shipping_document_result": () => {
      if (created) {
        const status = statuses[Math.min(check, statuses.length - 1)] ?? {};
        check += 1;
        return success({ result_list: [{ ...PARCEL, ...status }] });
      }
      return refusal(
        "logistics.shipping_document_should_print_first",
        "The package can not print now, please create shipping document first.",
      );
    },
  } satisfies Record<string, Responder>;
}

describe("Shopee label of an order whose document was never created", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens the label on the same click when Shopee finishes the new document a moment later", async () => {
    const { config, calls } = setup(newDocument([{ status: "PROCESSING" }, { status: "READY" }]));

    const label = await getShopeeShippingLabel(config, STORE, SERIAL);

    expect(Buffer.from(label.bytes).toString()).toBe("%PDF-1.7\n");
    expect(calls.filter((call) => call.path.endsWith("/create_shipping_document"))).toHaveLength(1);
  });

  it("tells Shopee's failure instead of waiting when the new document fails", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const { config, calls } = setup(
      newDocument([{ status: "FAILED", fail_message: "Waybill generation failed" }]),
    );

    const error = await getShopeeShippingLabel(config, STORE, SERIAL).catch(
      (failure: unknown) => failure,
    );

    expect(hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE)).toBe(false);
    expect(error).toMatchObject({ details: { retryable: false } });
    expect(calls.filter((call) => call.path.endsWith("/create_shipping_document"))).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith("shopee.label_document_failed", {
      orderSn: SERIAL,
      failMessage: "Waybill generation failed",
    });
  });

  it("logs the step while the new document is still processing", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const { config } = setup(newDocument([{ status: "PROCESSING" }]));

    const error = await getShopeeShippingLabel(config, STORE, SERIAL).catch(
      (failure: unknown) => failure,
    );

    expect(hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE)).toBe(true);
    expect(config.sleep).toHaveBeenCalledTimes(4);
    expect(warn).toHaveBeenCalledWith("shopee.label_waiting", {
      step: "document_processing",
      orderSn: SERIAL,
      shopeeAnswer: undefined,
    });
  });

  it("logs Shopee's hint while the carrier has not given the tracking number", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const { config, calls } = setup({
      ...newDocument([{ status: "READY" }]),
      "GET /api/v2/logistics/get_tracking_number": () =>
        success({ tracking_number: "", hint: "Tracking number is being generated" }),
    });

    const error = await getShopeeShippingLabel(config, STORE, SERIAL).catch(
      (failure: unknown) => failure,
    );

    expect(hasMarketplaceCause(error, LABEL_NOT_READY_CAUSE)).toBe(true);
    expect(hasMarketplaceCause(error, LABEL_WAIT_STEP_CAUSES.tracking_number)).toBe(true);
    expect(marketplaceIssues(error)).toEqual(["Tracking number is being generated"]);
    expect(calls.some((call) => call.path.endsWith("/create_shipping_document"))).toBe(false);
    expect(warn).toHaveBeenCalledWith("shopee.label_waiting", {
      step: "tracking_number",
      orderSn: SERIAL,
      shopeeAnswer: "Tracking number is being generated",
    });
  });
});

/** A document Shopee left processing: only a new one, created on request, comes out READY. */
function stuckDocument() {
  let renewed = false;
  return {
    ...newDocument([{ status: "READY" }]),
    "POST /api/v2/logistics/create_shipping_document": () => {
      renewed = true;
      return success({ result_list: [PARCEL] });
    },
    "POST /api/v2/logistics/get_shipping_document_result": () =>
      success({ result_list: [{ ...PARCEL, status: renewed ? "READY" : "PROCESSING" }] }),
  } satisfies Record<string, Responder>;
}

describe("Shopee label whose document Shopee left processing", () => {
  it("keeps waiting on the same document while nobody asks for a new one", async () => {
    const { config, calls } = setup(stuckDocument());

    const error = await getShopeeShippingLabel(config, STORE, SERIAL).catch(
      (failure: unknown) => failure,
    );

    expect(hasMarketplaceCause(error, LABEL_WAIT_STEP_CAUSES.document_processing)).toBe(true);
    expect(calls.some((call) => call.path.endsWith("/create_shipping_document"))).toBe(false);
  });

  it("asks Shopee for a new document and opens the label when the reseller asks again", async () => {
    const { config, calls } = setup(stuckDocument());

    const label = await getShopeeShippingLabel(config, STORE, SERIAL, { renewDocument: true });

    expect(Buffer.from(label.bytes).toString()).toBe("%PDF-1.7\n");
    expect(calls.filter((call) => call.path.endsWith("/create_shipping_document"))).toHaveLength(1);
  });
});

describe("Shopee label tracking number", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("brings the tracking number the label carries, so a scan of the label finds the order", async () => {
    const { config } = setup({});

    const label = await getShopeeShippingLabel(config, STORE, SERIAL);

    expect(label.trackingNumber).toBe("BR001");
  });

  it("still prints the label when Shopee does not say the tracking number", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const { config } = setup({
      "GET /api/v2/logistics/get_tracking_number": () =>
        refusal("logistics.package_not_exist", "Package does not exist."),
    });

    const label = await getShopeeShippingLabel(config, STORE, SERIAL);

    expect(Buffer.from(label.bytes).toString()).toBe("%PDF-1.7\n");
    expect(label.trackingNumber).toBeNull();
  });
});

describe("Shopee tracking number when the parcel ships", () => {
  it("reads the code Shopee gave the order's package", async () => {
    const { config, calls } = setup({});

    const code = await readShopeeTrackingNumber(config, STORE, SERIAL);

    expect(code).toBe("BR001");
    const asked = calls.find((call) => call.path.endsWith("/get_tracking_number"));
    expect(asked?.query.get("package_number")).toBe(PACKAGE);
  });

  it("asks for the code of one package when Shopee split the order, instead of the first one's", async () => {
    const { config, calls } = setup({
      "GET /api/v2/order/get_order_detail": () =>
        success({
          order_list: [
            {
              order_sn: SERIAL,
              order_status: "PROCESSED",
              package_list: [{ package_number: PACKAGE }, { package_number: "OFG-SECOND" }],
            },
          ],
        }),
    });

    const read = readShopeeTrackingNumber(config, STORE, SERIAL);

    await expect(read).rejects.toThrow(/dividiu este pedido em vários volumes/);
    expect(calls.some((call) => call.path.endsWith("/get_tracking_number"))).toBe(false);
  });

  it("says Shopee did not answer instead of that the order has no code", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const { config } = setup({
      "GET /api/v2/logistics/get_tracking_number": () => jsonResponse({}, 503),
    });

    const failure = await readShopeeTrackingNumber(config, STORE, SERIAL).catch(
      (error: unknown) => error,
    );

    expect(isRetryableError(failure)).toBe(true);
    expect(failure).toBeInstanceOf(Error);
    vi.restoreAllMocks();
  });

  it("has no code when Shopee refuses it for an order without a label", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const { config } = setup({
      "GET /api/v2/logistics/get_tracking_number": () =>
        refusal("logistics.package_not_exist", "Package does not exist."),
    });

    const code = await readShopeeTrackingNumber(config, STORE, SERIAL);

    expect(code).toBeNull();
    vi.restoreAllMocks();
  });

  it("has no code while Shopee has none for the order", async () => {
    const { config } = setup({
      "GET /api/v2/logistics/get_tracking_number": () => success({ tracking_number: "" }),
    });

    const code = await readShopeeTrackingNumber(config, STORE, SERIAL);

    expect(code).toBeNull();
  });
});

// Regression (27/12/2026): a sale the reseller had already sent outside SellBridge could be
// forwarded to the supplier again.
describe("Shopee parcel stage before the sale is forwarded", () => {
  it.each([
    ["READY_TO_SHIP", "LOGISTICS_READY", "waiting"],
    ["INVOICE_PENDING", "LOGISTICS_NOT_START", "waiting"],
    ["READY_TO_SHIP", "LOGISTICS_REQUEST_CREATED", "handled"],
    ["PROCESSED", "LOGISTICS_REQUEST_CREATED", "handled"],
    ["RETRY_SHIP", "LOGISTICS_PICKUP_RETRY", "handled"],
    ["SHIPPED", "LOGISTICS_PICKUP_DONE", "shipped"],
    ["COMPLETED", "LOGISTICS_DELIVERY_DONE", "delivered"],
  ])("%s with %s → %s", async (status, logisticsStatus, expected) => {
    const { config } = setup({
      "GET /api/v2/order/get_order_detail": () => orderDetail(status, logisticsStatus),
    });

    expect(await readShopeeParcelStage(config, STORE, SERIAL)).toBe(expected);
  });
});
