import { isAppError } from "@sellbridge/shared/errors";
import { describe, expect, it, vi } from "vitest";
import type { FetchLike } from "../http.ts";
import { ITEM_CLOSED_MESSAGE, ITEM_DELETED_MESSAGE } from "./error-messages.ts";
import { endedItemReason, heldItemReason, readMercadoLivreItemState } from "./item-state.ts";

const SELLER_ID = "123456789";
const ITEM_ID = "MLB1234567890";
const store = { externalShopId: SELLER_ID, accessToken: "test-token" };

function setup(answer: Response) {
  const request = vi.fn<FetchLike>(async () => answer);
  const config = {
    clientId: "client",
    clientSecret: "secret",
    fetchImplementation: request,
    retry: { retries: 0 },
  };
  return { request, config };
}

function item(status: string, subStatus: string[] | null = []) {
  return { id: ITEM_ID, seller_id: Number(SELLER_ID), status, sub_status: subStatus };
}

describe("endedItemReason", () => {
  it.each([
    ["closed", ["deleted"], ITEM_DELETED_MESSAGE],
    ["closed", [], ITEM_CLOSED_MESSAGE],
    ["closed", ["expired"], ITEM_CLOSED_MESSAGE],
    ["active", [], null],
    ["paused", ["out_of_stock"], null],
    ["under_review", ["waiting_for_patch"], null],
    ["inactive", [], null],
    ["payment_required", [], null],
    ["payment_required", [], null],
  ])("%s %j → %s", (status, subStatus, expected) => {
    expect(endedItemReason({ status, subStatus })).toBe(expected);
  });
});

describe("heldItemReason", () => {
  it.each([
    ["under_review", ["waiting_for_patch"], "marketplace_review"],
    ["under_review", [], "marketplace_review"],
    ["paused", [], "marketplace_paused"],
    ["paused", ["forbidden"], "marketplace_paused"],
    ["paused", ["out_of_stock"], null],
    ["active", [], null],
    ["closed", ["deleted"], null],
    ["inactive", [], "marketplace_review"],
    ["payment_required", [], "marketplace_paused"],
    ["under_review", ["warning"], null],
  ])("%s %j → %s", (status, subStatus, expected) => {
    expect(heldItemReason({ status, subStatus })).toBe(expected);
  });
});

describe("readMercadoLivreItemState", () => {
  it("tells a deleted item ended, reading it with the store's token", async () => {
    const { request, config } = setup(Response.json(item("closed", ["deleted"])));

    const state = await readMercadoLivreItemState(config, store, ITEM_ID);

    expect(state).toEqual({ kind: "ended", reason: ITEM_DELETED_MESSAGE });
    const [url, init] = request.mock.calls[0] ?? [];
    expect(String(url)).toBe(`https://api.mercadolibre.com/items/${ITEM_ID}`);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-token");
  });

  it("keeps an item without sub-status that is still active", async () => {
    const { config } = setup(Response.json(item("active", null)));

    await expect(readMercadoLivreItemState(config, store, ITEM_ID)).resolves.toEqual({
      kind: "live",
    });
  });

  it("does not release a hold when the marketplace returns an unrecognized status", async () => {
    const { config } = setup(Response.json(item("not_yet_active", [])));
    await expect(readMercadoLivreItemState(config, store, ITEM_ID)).resolves.toEqual({
      kind: "unchanged",
    });
  });

  it("tells an item Mercado Livre put under review is held there", async () => {
    const { config } = setup(Response.json(item("under_review", ["waiting_for_patch"])));

    await expect(readMercadoLivreItemState(config, store, ITEM_ID)).resolves.toEqual({
      kind: "held",
      reason: "marketplace_review",
    });
  });

  it("never ends an item of another seller", async () => {
    const other = { ...item("closed", ["deleted"]), seller_id: 987654321 };
    const { config } = setup(Response.json(other));

    await expect(readMercadoLivreItemState(config, store, ITEM_ID)).resolves.toBeNull();
  });

  it("throws when Mercado Livre cannot be read, so nothing ends on a guess", async () => {
    const { config } = setup(new Response("unavailable", { status: 503 }));

    const error = await readMercadoLivreItemState(config, store, ITEM_ID).catch(
      (caught: unknown) => caught,
    );

    expect(isAppError(error) && error.code).toBe("EXTERNAL_PROVIDER");
  });
});
