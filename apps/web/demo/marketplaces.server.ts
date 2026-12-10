import { randomBytes } from "node:crypto";
import type { AuthorizationRequest, MarketplaceId, ShopeeConfig } from "@sellbridge/marketplaces";
import { createDemoShopeeConnector } from "@sellbridge/marketplaces/testing";
import { environment } from "../src/lib/server/environment";
import {
  connectors as realConnectors,
  shopeeApiConfig as realShopeeApiConfig,
} from "../src/lib/server/marketplaces";

export * from "../src/lib/server/marketplaces";

/** Shopee answers from the demo stand-in; the other marketplaces stay as configured. */
export const connectors = {
  ...realConnectors,
  shopee: createDemoShopeeConnector({
    appUrl: environment.APP_URL,
    webhookSecret: randomBytes(16).toString("hex"),
  }),
};

export function oauthAuthorizationUrl(marketplace: MarketplaceId, request: AuthorizationRequest) {
  return connectors[marketplace].getAuthorizationUrl(request);
}

/** Direct Shopee calls (labels, profile) are refused: the demo never reaches Shopee. */
export const shopeeApiConfig: ShopeeConfig = {
  ...realShopeeApiConfig,
  fetchImplementation: async () =>
    Response.json(
      { error: "demo", message: "Shopee is not reachable from the demo" },
      { status: 503 },
    ),
};
