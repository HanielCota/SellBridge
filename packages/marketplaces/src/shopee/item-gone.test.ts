import { describe, expect, it, vi } from "vitest";
import { isMarketplaceListingEndedError } from "../errors.ts";
import type { DownloadImage } from "../tiktok-shop/image-download.ts";
import {
  endedItemReason,
  SHOPEE_ITEM_BANNED_MESSAGE,
  SHOPEE_ITEM_DELETED_MESSAGE,
  SHOPEE_ITEM_NOT_FOUND_MESSAGE,
} from "./item-gone.ts";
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
const STATUS_PATH = "GET /api/v2/product/get_item_base_info";

function success(response: unknown) {
  return jsonResponse({ request_id: "req-1", error: "", response });
}

function itemStatus(status: string) {
  return success({ item_list: [{ item_id: ITEM_ID, item_status: status }] });
}

function itemStatusRefusal() {
  return refusal("product.error_param_item_status", "Item status error", 400);
}

function setup(routes: Record<string, Responder>) {
  const api = fakeShopee(routes);
  const connector = createShopeeConnector({
    partnerId: PARTNER_ID,
    partnerKey: PARTNER_KEY,
    webhookUrl: "https://sellbridge.test/api/webhooks/shopee",
    fetchImplementation: api.fetchImplementation,
    now: () => new Date("2026-12-04T13:00:00Z"),
    sleep: vi.fn<(milliseconds: number) => Promise<void>>(async () => {}),
    retry: { retries: 0 },
    downloadImage: vi.fn<DownloadImage>(async () => ({
      status: 200,
      contentType: "image/png",
      bytes: new Uint8Array([137, 80, 78, 71]),
    })),
  });
  return { ...api, connector };
}

async function failureOf(update: Promise<void>): Promise<unknown> {
  try {
    await update;
    return null;
  } catch (error) {
    return error;
  }
}

async function stockUpdateFailure(routes: Record<string, Responder>): Promise<unknown> {
  const { connector } = setup({
    "POST /api/v2/product/update_stock": itemStatusRefusal,
    ...routes,
  });
  return failureOf(connector.updateStockPrice(STORE, { externalId: String(ITEM_ID), stock: 2 }));
}

describe("endedItemReason", () => {
  it.each([
    ["BANNED", SHOPEE_ITEM_BANNED_MESSAGE],
    ["SELLER_DELETE", SHOPEE_ITEM_DELETED_MESSAGE],
    ["SHOPEE_DELETE", SHOPEE_ITEM_DELETED_MESSAGE],
    [null, SHOPEE_ITEM_DELETED_MESSAGE],
  ])("ends a publication whose item status is %s", (status, reason) => {
    const result = endedItemReason(status);

    expect(result).toBe(reason);
  });

  it.each(["NORMAL", "UNLIST", "REVIEWING"])("keeps a publication whose item is %s", (status) => {
    const result = endedItemReason(status);

    expect(result).toBeNull();
  });
});

describe("Shopee update of an item Shopee took down", () => {
  it("ends the publication when the refused item is banned on Shopee", async () => {
    const error = await stockUpdateFailure({ [STATUS_PATH]: () => itemStatus("BANNED") });

    expect(isMarketplaceListingEndedError(error)).toBe(true);
    expect(error).toHaveProperty("message", SHOPEE_ITEM_BANNED_MESSAGE);
  });

  it("ends the publication when the refused item was deleted on Shopee", async () => {
    const error = await stockUpdateFailure({ [STATUS_PATH]: () => itemStatus("SHOPEE_DELETE") });

    expect(isMarketplaceListingEndedError(error)).toBe(true);
    expect(error).toHaveProperty("message", SHOPEE_ITEM_DELETED_MESSAGE);
  });

  it("ends the publication when Shopee no longer lists the refused item", async () => {
    const error = await stockUpdateFailure({ [STATUS_PATH]: () => success({ item_list: [] }) });

    expect(isMarketplaceListingEndedError(error)).toBe(true);
  });

  it.each(["error_item_uneditable", "product.error_item_uneditable"])(
    "ends the publication when Shopee answers %s for a banned item",
    async (errorName) => {
      const error = await stockUpdateFailure({
        "POST /api/v2/product/update_stock": () =>
          refusal(errorName, "Can't edit this item. item status can not support editing."),
        [STATUS_PATH]: () => itemStatus("BANNED"),
      });

      expect(isMarketplaceListingEndedError(error)).toBe(true);
      expect(error).toHaveProperty("message", SHOPEE_ITEM_BANNED_MESSAGE);
    },
  );

  it("keeps the publication when the refused item is only under review", async () => {
    const error = await stockUpdateFailure({ [STATUS_PATH]: () => itemStatus("REVIEWING") });

    expect(error).toBeInstanceOf(Error);
    expect(isMarketplaceListingEndedError(error)).toBe(false);
  });

  it("keeps the original refusal when the item status cannot be read", async () => {
    const error = await stockUpdateFailure({
      [STATUS_PATH]: () => refusal("error_server", "Internal error", 500),
    });

    expect(error).toBeInstanceOf(Error);
    expect(isMarketplaceListingEndedError(error)).toBe(false);
  });

  it("ends the publication without a status read when Shopee says the item is gone", async () => {
    const { connector, calls } = setup({
      "POST /api/v2/product/update_stock": () =>
        refusal("product.error_item_not_found", "Item not found"),
    });

    const error = await failureOf(
      connector.updateStockPrice(STORE, { externalId: String(ITEM_ID), stock: 2 }),
    );

    expect(isMarketplaceListingEndedError(error)).toBe(true);
    expect(error).toHaveProperty("message", SHOPEE_ITEM_NOT_FOUND_MESSAGE);
    expect(calls.some(({ path }) => path.endsWith("/get_item_base_info"))).toBe(false);
  });
});

const VIOLATION_PATH = "GET /api/v2/product/get_item_violation_info";

function violation(details: unknown) {
  return success({
    item_list: [{ item_id: ITEM_ID, item_status: "BANNED", item_status_details: details }],
  });
}

describe("Shopee banned item with the violation Shopee reports", () => {
  it("shows Shopee's reason, suggestion and deadline on the ended publication", async () => {
    const { connector, calls } = setup({
      "POST /api/v2/product/update_stock": itemStatusRefusal,
      [STATUS_PATH]: () => itemStatus("BANNED"),
      [VIOLATION_PATH]: () =>
        violation([
          {
            violation_type: "Spam",
            violation_reason: "Duplicate listing",
            suggestion: "Delete the repeated listing",
            fix_deadline_time: Date.parse("2026-12-06T13:30:00Z") / 1_000,
            update_time: Date.parse("2026-12-03T10:00:00Z") / 1_000,
          },
        ]),
    });

    const error = await failureOf(
      connector.updateStockPrice(STORE, { externalId: String(ITEM_ID), stock: 2 }),
    );

    expect(isMarketplaceListingEndedError(error)).toBe(true);
    expect(error).toHaveProperty(
      "message",
      [
        "A Shopee bloqueou este anúncio e ele saiu do ar.",
        "Tipo de problema: anúncio repetido ou com informação enganosa.",
        "O que a Shopee escreveu: “Duplicate listing”",
        "O que a Shopee pede: “Delete the repeated listing”",
        "Prazo para corrigir na Shopee: até 06/12/2026 às 10:30.",
        "Para vender o produto de novo, exclua esta publicação e publique de novo seguindo o que a Shopee pede.",
      ].join("\n"),
    );
    const violationCall = calls.find(({ path }) => path.endsWith("/get_item_violation_info"));
    expect(violationCall?.query.getAll("item_id_list")).toEqual([String(ITEM_ID)]);
  });

  it("puts Shopee's text on one line and cuts a very long one", async () => {
    const longReason = "Repeated\n\n   listing " + "x".repeat(400);
    const error = await stockUpdateFailure({
      [STATUS_PATH]: () => itemStatus("BANNED"),
      [VIOLATION_PATH]: () => violation([{ violation_type: "Spam", violation_reason: longReason }]),
    });

    const message = error instanceof Error ? error.message : "";
    const line = message.split("\n").find((text) => text.startsWith("O que a Shopee escreveu"));
    expect(line?.startsWith("O que a Shopee escreveu: “Repeated listing xxx")).toBe(true);
    expect(line?.length).toBeLessThan(340);
  });

  it("keeps the plain banned notice when Shopee lists no violation", async () => {
    const error = await stockUpdateFailure({
      [STATUS_PATH]: () => itemStatus("BANNED"),
      [VIOLATION_PATH]: () => violation([]),
    });

    expect(isMarketplaceListingEndedError(error)).toBe(true);
    expect(error).toHaveProperty("message", SHOPEE_ITEM_BANNED_MESSAGE);
  });

  it("still ends the publication with the plain notice when the violation cannot be read", async () => {
    const error = await stockUpdateFailure({
      [STATUS_PATH]: () => itemStatus("BANNED"),
      [VIOLATION_PATH]: () => refusal("error_param", "item_status does not match latest violation"),
    });

    expect(isMarketplaceListingEndedError(error)).toBe(true);
    expect(error).toHaveProperty("message", SHOPEE_ITEM_BANNED_MESSAGE);
  });

  it("does not ask for the violation of an item Shopee deleted", async () => {
    const { connector, calls } = setup({
      "POST /api/v2/product/update_stock": itemStatusRefusal,
      [STATUS_PATH]: () => itemStatus("SHOPEE_DELETE"),
    });

    await failureOf(connector.updateStockPrice(STORE, { externalId: String(ITEM_ID), stock: 2 }));

    expect(calls.some(({ path }) => path.endsWith("/get_item_violation_info"))).toBe(false);
  });
});
