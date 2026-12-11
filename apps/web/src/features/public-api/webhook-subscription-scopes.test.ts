import { API_EVENT_TYPES } from "@sellbridge/shared/public-api";
import { describe, expect, it } from "vitest";
import { authorizedWebhookEvents } from "./webhook-subscription-scopes";

describe("authorizedWebhookEvents", () => {
  it("requires event and resource access in addition to webhook management", () => {
    expect(() => authorizedWebhookEvents(["order.created"], ["webhooks:manage"])).toThrow(
      "events:read",
    );
    expect(() =>
      authorizedWebhookEvents(["order.created"], ["webhooks:manage", "events:read"]),
    ).toThrow("orders:read");
    expect(
      authorizedWebhookEvents(["order.created"], ["webhooks:manage", "events:read", "orders:read"]),
    ).toEqual(["order.created"]);
  });

  it("requires all current resource scopes for a wildcard and stores an explicit list", () => {
    expect(() =>
      authorizedWebhookEvents([], ["webhooks:manage", "events:read", "orders:read"]),
    ).toThrow("listings:read");
    expect(
      authorizedWebhookEvents(
        [],
        ["webhooks:manage", "events:read", "orders:read", "listings:read"],
      ),
    ).toEqual(API_EVENT_TYPES);
  });
});
