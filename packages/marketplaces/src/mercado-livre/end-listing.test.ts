import { describe, expect, it, vi } from "vitest";
import { isRetryableError } from "../errors.ts";
import type { FetchLike } from "../http.ts";
import { createMercadoLivreConnector } from "./mercado-livre-connector.ts";

const SELLER_ID = "123456789";
const ITEM_ID = "MLB1234567890";
const ITEM_URL = `https://api.mercadolibre.com/items/${ITEM_ID}`;
const STORE = { externalShopId: SELLER_ID, accessToken: "test-token" };

function item(status: string, subStatus: string[] = []): Response {
  return Response.json({
    id: ITEM_ID,
    seller_id: Number(SELLER_ID),
    status,
    sub_status: subStatus,
  });
}

function ok(): Response {
  return Response.json({ id: ITEM_ID });
}

function failure(status: number, message: string): Response {
  return Response.json({ message, error: message, status, cause: [] }, { status });
}

/** Answers each request with the next response, in order. */
function setup(...answers: Response[]) {
  const queue = [...answers];
  const request = vi.fn<FetchLike>(async () => {
    const next = queue.shift();
    if (next === undefined) {
      throw new Error("Unexpected request to Mercado Livre");
    }
    return next;
  });
  const connector = createMercadoLivreConnector({
    clientId: "client",
    clientSecret: "secret",
    fetchImplementation: request,
    retry: { retries: 0 },
  });
  return { request, connector };
}

function sent(request: ReturnType<typeof setup>["request"]) {
  return request.mock.calls.map(([url, init]) => [
    init?.method ?? "GET",
    url,
    typeof init?.body === "string" ? JSON.parse(init.body) : null,
  ]);
}

function endListing(connector: ReturnType<typeof setup>["connector"]) {
  return connector.endListing(STORE, { externalId: ITEM_ID, title: "Botinha infantil rosa" });
}

describe("Mercado Livre endListing", () => {
  it("closes a live item and then deletes it", async () => {
    const { request, connector } = setup(item("active"), ok(), ok());

    const result = await endListing(connector);

    expect(result).toBe("deleted");
    expect(sent(request)).toEqual([
      ["GET", ITEM_URL, null],
      ["PUT", ITEM_URL, { status: "closed" }],
      ["PUT", ITEM_URL, { deleted: "true" }],
    ]);
  });

  it("closes a paused item before deleting it", async () => {
    const { request, connector } = setup(item("paused", ["out_of_stock"]), ok(), ok());

    await endListing(connector);

    expect(sent(request)[1]).toEqual(["PUT", ITEM_URL, { status: "closed" }]);
  });

  it("only deletes an item that is already closed", async () => {
    const { request, connector } = setup(item("closed"), ok());

    await endListing(connector);

    expect(sent(request)).toEqual([
      ["GET", ITEM_URL, null],
      ["PUT", ITEM_URL, { deleted: "true" }],
    ]);
  });

  it("only deletes an item removed by moderation, as the docs say", async () => {
    const { request, connector } = setup(item("under_review", ["forbidden"]), ok());

    await endListing(connector);

    expect(sent(request).map(([, , body]) => body)).toEqual([null, { deleted: "true" }]);
  });

  it("counts an item already deleted on Mercado Livre as already gone", async () => {
    const { request, connector } = setup(item("closed", ["deleted"]));

    const result = await endListing(connector);

    expect(result).toBe("already_gone");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("counts an item Mercado Livre no longer finds as already gone", async () => {
    const { connector } = setup(failure(404, "item not found"));

    const result = await endListing(connector);

    expect(result).toBe("already_gone");
  });

  it("retries later when the close has not settled yet", async () => {
    const { connector } = setup(
      item("active"),
      ok(),
      failure(409, "item optimistic locking error: conflict"),
    );

    const error = await endListing(connector).catch((caught: unknown) => caught);

    expect(isRetryableError(error)).toBe(true);
  });
});
