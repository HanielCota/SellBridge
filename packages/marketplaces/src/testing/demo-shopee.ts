import type { MarketplaceConnector } from "../types.ts";
import { encodeMockAuthorizationCode } from "./codec.ts";
import { demoShopeeAuthorizePage } from "./demo-shopee-page.ts";
import { createMockConnector } from "./mock-connector.ts";

/** The local page that stands in for the Shopee consent screen in the demo. */
export const DEMO_SHOPEE_AUTHORIZE_PATH = "/demo/shopee-authorize";

/** Each simulated listing takes a few seconds, so the progress can be watched in the demo. */
const DEMO_PUBLISH_LATENCY_MILLISECONDS = 3_000;

/**
 * A Shopee stand-in for the local demo: consent on a local page, listings "published" by the mock
 * connector. It never reaches Shopee; the demo entry points refuse to start in production.
 */
export function createDemoShopeeConnector(config: {
  appUrl: string;
  webhookSecret: string;
}): MarketplaceConnector {
  const mock = createMockConnector({
    appUrl: config.appUrl,
    webhookSecret: config.webhookSecret,
    latencyMilliseconds: DEMO_PUBLISH_LATENCY_MILLISECONDS,
  });
  return {
    ...mock,
    id: "shopee",
    displayName: "Shopee (demonstração)",
    getAuthorizationUrl(request) {
      const url = new URL(DEMO_SHOPEE_AUTHORIZE_PATH, config.appUrl);
      url.searchParams.set("state", request.state);
      url.searchParams.set("redirect_uri", request.redirectUri);
      return url.toString();
    },
  };
}

const DEMO_SHOP_NAME = "Loja de demonstração";

export type DemoConsentAnswer =
  { kind: "page"; html: string } | { kind: "redirect"; location: string } | { kind: "invalid" };

/**
 * Answers the demo consent page: the page itself, then a fake code (Autorizar) or a refusal
 * (Recusar) sent to the Shopee callback of this app only.
 */
export function answerDemoShopeeConsent(url: URL, appUrl: string): DemoConsentAnswer {
  const state = url.searchParams.get("state") ?? "";
  const redirectUri = url.searchParams.get("redirect_uri") ?? "";
  const expected = new URL("/api/oauth/shopee/callback", appUrl).href;
  if (redirectUri !== expected || state === "") {
    return { kind: "invalid" };
  }
  const decision = url.searchParams.get("decision");
  if (decision === null) {
    return {
      kind: "page",
      html: demoShopeeAuthorizePage({ state, redirectUri, shopName: DEMO_SHOP_NAME }),
    };
  }
  const callback = new URL(redirectUri);
  callback.searchParams.set("state", state);
  if (decision !== "allow") {
    callback.searchParams.set("error", "access_denied");
    return { kind: "redirect", location: callback.href };
  }
  callback.searchParams.set("code", encodeMockAuthorizationCode(DEMO_SHOP_NAME));
  callback.searchParams.set("shop_id", String(Date.now()).slice(-9));
  return { kind: "redirect", location: callback.href };
}
