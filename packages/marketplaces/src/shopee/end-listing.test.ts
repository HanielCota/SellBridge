import { describe, expect, it } from "vitest";
import { isMarketplaceError, isRetryableError } from "../errors.ts";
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
const DELETE_PATH = "/api/v2/product/delete_item";
const DELETE_ROUTE = `POST ${DELETE_PATH}`;
const STATUS_ROUTE = "GET /api/v2/product/get_item_base_info";

function deleted(): Response {
  return jsonResponse({ request_id: "req-1", error: "", message: "", warning: "" });
}

function itemStatus(status: string | null): Response {
  const itemList = status === null ? [] : [{ item_id: ITEM_ID, item_status: status }];
  return jsonResponse({ request_id: "req-2", error: "", response: { item_list: itemList } });
}

function setup(routes: Record<string, Responder>) {
  const api = fakeShopee(routes);
  const connector = createShopeeConnector({
    partnerId: PARTNER_ID,
    partnerKey: PARTNER_KEY,
    fetchImplementation: api.fetchImplementation,
    retry: { retries: 0, sleep: async () => {} },
  });
  return { ...api, connector };
}

function endListing(connector: ReturnType<typeof setup>["connector"], externalId: string) {
  return connector.endListing(STORE, { externalId, title: "Botinha infantil rosa" });
}

async function failureOf(ending: Promise<unknown>): Promise<unknown> {
  try {
    await ending;
  } catch (error) {
    return error;
  }
  throw new Error("Expected the deletion to be refused");
}

describe("Shopee endListing", () => {
  it("deletes the whole item with delete_item", async () => {
    const { connector, calls } = setup({ [DELETE_ROUTE]: deleted });

    const result = await endListing(connector, String(ITEM_ID));

    expect(result).toBe("deleted");
    expect(calls.map((call) => [call.method, call.path, call.json])).toEqual([
      ["POST", DELETE_PATH, { item_id: ITEM_ID }],
    ]);
  });

  it("deletes the item of one colour of a grouped listing by its item id", async () => {
    const { connector, calls } = setup({ [DELETE_ROUTE]: deleted });

    await endListing(connector, `${ITEM_ID}:98765`);

    expect(calls[0]?.json).toEqual({ item_id: ITEM_ID });
  });

  it("counts an item Shopee no longer finds as already gone", async () => {
    const { connector } = setup({
      [DELETE_ROUTE]: () => refusal("product.error_item_not_found", "Item_id is not found."),
    });

    const result = await endListing(connector, String(ITEM_ID));

    expect(result).toBe("already_gone");
  });

  it("counts an item the seller already deleted on Shopee as already gone", async () => {
    const { connector } = setup({
      [DELETE_ROUTE]: () => refusal("error_param_item_status", "Item status error."),
      [STATUS_ROUTE]: () => itemStatus("SELLER_DELETE"),
    });

    const result = await endListing(connector, String(ITEM_ID));

    expect(result).toBe("already_gone");
  });

  it.each([
    ["error_cannt_delete_in_promotion", "Item cannot be deleted when item is under promotion."],
    ["error_slash_price_item_delete_lock", "In slash sale, item cannot be deleted."],
  ])("explains the promotion refusal %s without retrying", async (errorName, message) => {
    const { connector } = setup({
      [DELETE_ROUTE]: () => refusal(errorName, message),
      [STATUS_ROUTE]: () => itemStatus("NORMAL"),
    });

    const failure = await failureOf(endListing(connector, String(ITEM_ID)));

    expect(isMarketplaceError(failure) && failure.message).toContain("em promoção");
    expect(isRetryableError(failure)).toBe(false);
  });

  it("explains the holiday mode refusal", async () => {
    const { connector } = setup({
      [DELETE_ROUTE]: () => refusal("error_holiday_on_del_item", "Shop is under vocation mode."),
    });

    const failure = await failureOf(endListing(connector, String(ITEM_ID)));

    expect(isMarketplaceError(failure) && failure.message).toContain("modo férias");
  });

  it("keeps a refusal of a live item as Shopee gave it", async () => {
    const { connector } = setup({
      [DELETE_ROUTE]: () =>
        refusal("error_cannot_delete_item", "Delete item failed. please try later."),
      [STATUS_ROUTE]: () => itemStatus("NORMAL"),
    });

    const failure = await failureOf(endListing(connector, String(ITEM_ID)));

    expect(isMarketplaceError(failure)).toBe(true);
  });

  it("refuses an external id that is not a Shopee item", async () => {
    const { connector, calls } = setup({ [DELETE_ROUTE]: deleted });

    const failure = await failureOf(endListing(connector, "not-an-item"));

    expect(failure).toBeInstanceOf(Error);
    expect(calls).toHaveLength(0);
  });
});
