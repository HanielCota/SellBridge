import { beforeEach, describe, expect, test } from "vitest";
import { createDatabase } from "@sellbridge/database/client";
import type { AsaasContext } from "./context.ts";
import {
  connectOwnAsaasAccount,
  ownAccountWebhookToken,
  OwnAsaasAccountRefusedError,
} from "./own-account.ts";

const PLATFORM_WALLET = "wallet_sellbridge";
const WEBHOOK = {
  url: "https://sellbridge.test/api/webhooks/asaas-conta-propria/supplier-1",
  email: "time@sellbridge.test",
  authToken: "a".repeat(64),
};

type Reply = { status: number; body: unknown };
const requests: { method: string; path: string; key: string | null; body: unknown }[] = [];
let replies: Reply[] = [];

async function fakeAsaas(url: string, init: RequestInit = {}): Promise<Response> {
  requests.push({
    method: init.method ?? "GET",
    path: new URL(url).pathname,
    key: new Headers(init.headers).get("access_token"),
    body: typeof init.body === "string" ? JSON.parse(init.body) : null,
  });
  const reply = replies.shift() ?? { status: 500, body: {} };
  return new Response(JSON.stringify(reply.body), {
    status: reply.status,
    headers: { "content-type": "application/json" },
  });
}

const context: AsaasContext = {
  database: createDatabase("postgres://unused:unused@localhost:1/unused"),
  cipher: { encrypt: (value: string) => value, decrypt: (value: string) => value },
  settings: {
    apiUrl: "https://asaas.test/v3",
    apiKey: "platform-key",
    walletId: PLATFORM_WALLET,
    webhookToken: "t".repeat(40),
  },
  fetchImplementation: fakeAsaas,
};

const owner = {
  status: 200,
  body: { cpfCnpj: "12.345.678/0001-90", companyName: "Cestaria Própria Ltda" },
};
const wallet = (id: string) => ({ status: 200, body: { data: [{ id }] } });
const webhooks = (urls: string[]) => ({
  status: 200,
  body: { data: urls.map((url, index) => ({ id: `wh_${index}`, url })) },
});

async function refusal(promise: Promise<unknown>): Promise<OwnAsaasAccountRefusedError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof OwnAsaasAccountRefusedError)) {
    throw new Error(`Expected an OwnAsaasAccountRefusedError, got ${String(error)}`);
  }
  return error;
}

beforeEach(() => {
  requests.length = 0;
  replies = [];
});

describe("connectOwnAsaasAccount", () => {
  test("reads the account with the supplier's key and sets up its payment notices", async () => {
    replies = [owner, wallet("wallet_own"), webhooks([]), { status: 200, body: { id: "wh_new" } }];

    const connected = await connectOwnAsaasAccount(context, {
      apiKey: "own-key",
      knownDocuments: ["12345678000190"],
      webhook: WEBHOOK,
    });

    expect(connected).toEqual({
      walletId: "wallet_own",
      document: "12345678000190",
      holderName: "Cestaria Própria Ltda",
    });
    expect(requests.map((request) => request.key)).toEqual([
      "own-key",
      "own-key",
      "own-key",
      "own-key",
    ]);
    expect(requests.at(-1)).toMatchObject({
      method: "POST",
      path: "/v3/webhooks",
      body: { url: WEBHOOK.url, authToken: WEBHOOK.authToken, enabled: true },
    });
  });

  test("does not add the payment notices twice when connecting again", async () => {
    replies = [owner, wallet("wallet_own"), webhooks([WEBHOOK.url])];

    await connectOwnAsaasAccount(context, {
      apiKey: "own-key",
      knownDocuments: [],
      webhook: WEBHOOK,
    });

    expect(requests.map((request) => request.method)).toEqual(["GET", "GET", "GET"]);
  });

  test("refuses a key Asaas does not accept", async () => {
    replies = [{ status: 401, body: {} }];

    const error = await refusal(
      connectOwnAsaasAccount(context, { apiKey: "wrong", knownDocuments: [], webhook: WEBHOOK }),
    );

    expect(error.reason).toBe("key_refused");
  });

  test("refuses a key without the permission to set up the payment notices", async () => {
    replies = [owner, wallet("wallet_own"), webhooks([]), { status: 403, body: {} }];

    const error = await refusal(
      connectOwnAsaasAccount(context, { apiKey: "own-key", knownDocuments: [], webhook: WEBHOOK }),
    );

    expect(error.reason).toBe("key_lacks_permission");
  });

  test("refuses the account of another CNPJ than the supplier's", async () => {
    replies = [owner];

    const error = await refusal(
      connectOwnAsaasAccount(context, {
        apiKey: "own-key",
        knownDocuments: ["98765432000110"],
        webhook: WEBHOOK,
      }),
    );

    expect(error).toMatchObject({ reason: "other_document", accountDocument: "12345678000190" });
  });

  test("refuses SellBridge's own account", async () => {
    replies = [owner, wallet(PLATFORM_WALLET)];

    const error = await refusal(
      connectOwnAsaasAccount(context, { apiKey: "own-key", knownDocuments: [], webhook: WEBHOOK }),
    );

    expect(error.reason).toBe("platform_account");
  });
});

describe("ownAccountWebhookToken", () => {
  test("gives each supplier its own token, the same every time", () => {
    const first = ownAccountWebhookToken(context, "supplier-1");

    expect(ownAccountWebhookToken(context, "supplier-1")).toBe(first);
    expect(ownAccountWebhookToken(context, "supplier-2")).not.toBe(first);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
  });

  test("never gives a token with five equal characters in a row, which Asaas refuses", () => {
    // With this context, this supplier's first signature has "ccccc" in it.
    const token = ownAccountWebhookToken(context, "609290c9-a928-4407-8619-f05a8cee4907");

    expect(token).not.toMatch(/(.)\1{4}/);
    expect(ownAccountWebhookToken(context, "609290c9-a928-4407-8619-f05a8cee4907")).toBe(token);
  });
});
