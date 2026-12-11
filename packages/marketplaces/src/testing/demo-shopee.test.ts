import { describe, expect, it } from "vitest";
import { decodeMockAuthorizationCode } from "./codec.ts";
import { answerDemoShopeeConsent, createDemoShopeeConnector } from "./demo-shopee.ts";

const APP_URL = "http://127.0.0.1:3200";
const CALLBACK = `${APP_URL}/api/oauth/shopee/callback`;

function consentUrl(params: Record<string, string>): URL {
  const url = new URL("/demo/shopee-authorize", APP_URL);
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, value);
  }
  return url;
}

describe("createDemoShopeeConnector", () => {
  it("sends the consent to the local demo page", () => {
    const connector = createDemoShopeeConnector({ appUrl: APP_URL, webhookSecret: "s" });

    const url = new URL(connector.getAuthorizationUrl({ state: "abc", redirectUri: CALLBACK }));

    expect(url.origin + url.pathname).toBe(`${APP_URL}/demo/shopee-authorize`);
    expect(url.searchParams.get("state")).toBe("abc");
    expect(connector.id).toBe("shopee");
  });
});

describe("answerDemoShopeeConsent", () => {
  it("shows the page with both buttons first", () => {
    const answer = answerDemoShopeeConsent(
      consentUrl({ state: "abc", redirect_uri: CALLBACK }),
      APP_URL,
    );

    expect(answer.kind).toBe("page");
    expect(answer.kind === "page" ? answer.html : "").toContain("Autorizar");
    expect(answer.kind === "page" ? answer.html : "").toContain("Recusar");
  });

  it("returns a code the mock connector accepts when authorized", () => {
    const answer = answerDemoShopeeConsent(
      consentUrl({ state: "abc", redirect_uri: CALLBACK, decision: "allow" }),
      APP_URL,
    );

    const location = new URL(answer.kind === "redirect" ? answer.location : "http://x");
    expect(location.origin + location.pathname).toBe(CALLBACK);
    expect(location.searchParams.get("state")).toBe("abc");
    expect(decodeMockAuthorizationCode(location.searchParams.get("code") ?? "")).not.toBeNull();
    expect(location.searchParams.get("shop_id")).toMatch(/^\d+$/);
  });

  it("returns no code when refused", () => {
    const answer = answerDemoShopeeConsent(
      consentUrl({ state: "abc", redirect_uri: CALLBACK, decision: "deny" }),
      APP_URL,
    );

    const location = new URL(answer.kind === "redirect" ? answer.location : "http://x");
    expect(location.searchParams.get("code")).toBeNull();
    expect(location.searchParams.get("error")).toBe("access_denied");
  });

  it("never redirects outside this app's Shopee callback", () => {
    const answer = answerDemoShopeeConsent(
      consentUrl({ state: "abc", redirect_uri: "https://evil.example/cb", decision: "allow" }),
      APP_URL,
    );

    expect(answer).toEqual({ kind: "invalid" });
  });

  it("escapes the state in the page", () => {
    const answer = answerDemoShopeeConsent(
      consentUrl({ state: '"><script>', redirect_uri: CALLBACK }),
      APP_URL,
    );

    expect(answer.kind === "page" ? answer.html : "").not.toContain("<script>");
  });
});
