import { describe, expect, it } from "vitest";
import { isMarketplaceError, isRetryableError } from "../errors.ts";
import { createMockConnector } from "./mock-connector.ts";

const STORE = { accessToken: "mock-access-1", externalShopId: "mock-shop" };
const connector = createMockConnector({
  appUrl: "http://localhost",
  webhookSecret: "secret",
  latencyMilliseconds: 0,
});

function endListing(title: string) {
  return connector.endListing(STORE, { externalId: "MOCK-ITEM-1", title });
}

describe("simulated store endListing", () => {
  it("deletes a listing", async () => {
    const result = await endListing("Botinha infantil rosa");

    expect(result).toBe("deleted");
  });

  it("answers a listing already deleted on the store as already gone", async () => {
    const result = await endListing("Botinha [ja apagado]");

    expect(result).toBe("already_gone");
  });

  it("refuses a listing in promotion without retrying", async () => {
    const error = await endListing("Botinha [exclusao recusada]").catch(
      (caught: unknown) => caught,
    );

    expect(isMarketplaceError(error)).toBe(true);
    expect(isRetryableError(error)).toBe(false);
  });
});
