import { remoteRemovalRefusal } from "@sellbridge/shared/listing-removal";
import { describe, expect, it } from "vitest";
import { createConnectorRegistry } from "./registry.ts";

/** Legacy database identifiers must never reactivate an executable simulated adapter. */
describe("createConnectorRegistry", () => {
  it("advertises remote removal only where a live connector implements it", () => {
    const connectors = createConnectorRegistry({});
    const live = Object.values(connectors).filter(({ id }) => id !== "mock");
    expect(live.map((connector) => typeof connector.endListing === "function")).toEqual(
      live.map(({ id }) => remoteRemovalRefusal(id) === null),
    );
  });
  it("keeps the retired marketplace unavailable regardless of old settings", async () => {
    const settings = { appUrl: "http://localhost:3000", mockWebhookSecret: "old-secret" };
    const registry = createConnectorRegistry({
      mercadoLivre: { clientId: undefined, clientSecret: undefined },
      ...settings,
    });
    expect(registry.mock.isConfigured()).toBe(false);
    await expect(
      registry.mock.exchangeCode({ code: "x", redirectUri: settings.appUrl }),
    ).rejects.toThrow(/ainda não está disponível/);
  });

  it("enables TikTok Shop only with app key, secret and service id", () => {
    const keysOnly = { appKey: "key", appSecret: "secret", serviceId: undefined };

    const partial = createConnectorRegistry({ tiktokShop: keysOnly }).tiktok_shop;
    const complete = createConnectorRegistry({
      tiktokShop: { ...keysOnly, serviceId: "7123" },
    }).tiktok_shop;

    expect(createConnectorRegistry({}).tiktok_shop.isConfigured()).toBe(false);
    expect(partial.isConfigured()).toBe(false);
    expect(complete.isConfigured()).toBe(true);
  });

  it("enables Shopee only with partner id and key", () => {
    const keyOnly = { partnerId: undefined, partnerKey: "key", sandbox: false };

    expect(createConnectorRegistry({}).shopee.isConfigured()).toBe(false);
    expect(createConnectorRegistry({ shopee: keyOnly }).shopee.isConfigured()).toBe(false);
    expect(
      createConnectorRegistry({
        shopee: { ...keyOnly, partnerId: "2001887" },
      }).shopee.isConfigured(),
    ).toBe(true);
  });

  it("enables Mercado Livre only with real credentials", () => {
    expect(createConnectorRegistry({}).mercado_livre.isConfigured()).toBe(false);
    expect(
      createConnectorRegistry({
        mercadoLivre: { clientId: "client", clientSecret: "secret" },
      }).mercado_livre.isConfigured(),
    ).toBe(true);
  });
});
