import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import {
  createDeveloperApiKey,
  insertPartnerDelivery,
  savePartnerWebhookEndpoint,
} from "@sellbridge/database/repositories";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WebhookRequest } from "../lib/webhook-http.ts";
import { signPartnerEvent } from "../lib/partner-webhook-signature.ts";
import { createTestUsers } from "@sellbridge/database/testing";
import { createWorkerTestEnvironment } from "../testing/fixtures.ts";
import { createPartnerWebhookProcessor } from "./partner-webhooks.ts";

const { database, cipher } = createWorkerTestEnvironment();
const secret = "whsec_teste_do_parceiro";
const now = new Date("2030-01-01T00:00:00Z");
let users: Awaited<ReturnType<typeof createTestUsers>>;
let keyId = "";
let endpointId = "";

beforeAll(async () => {
  users = await createTestUsers(database, 1);
  const owner = users.ids[0];
  if (owner === undefined) {
    throw new Error("No test user");
  }
  const key = await createDeveloperApiKey(database, {
    name: "Loja Pronta",
    prefix: `sb_dev_${randomUUID().slice(0, 8)}`,
    secretHash: randomUUID(),
    scopes: ["webhooks:manage"],
    createdByUserId: owner,
    expiresAt: new Date("2031-01-01T00:00:00Z"),
  });
  keyId = key.id;
  const endpoint = await savePartnerWebhookEndpoint(database, {
    developerApiKeyId: keyId,
    url: "http://127.0.0.1:3100/api/sellbridge/events",
    secretEnc: cipher.encrypt(secret),
    now,
  });
  endpointId = endpoint.id;
});

afterAll(async () => {
  await database.delete(schema.developerApiKeys).where(eq(schema.developerApiKeys.id, keyId));
  await users.cleanup();
  await database.$client.end();
});

async function statusOf(id: string) {
  const [row] = await database
    .select({
      status: schema.partnerWebhookDeliveries.status,
      attempts: schema.partnerWebhookDeliveries.attempts,
      nextAttemptAt: schema.partnerWebhookDeliveries.nextAttemptAt,
    })
    .from(schema.partnerWebhookDeliveries)
    .where(eq(schema.partnerWebhookDeliveries.id, id));
  return row;
}

describe("createPartnerWebhookProcessor", () => {
  it("sends the envelope signed with the endpoint secret and marks it delivered", async () => {
    const id = await insertPartnerDelivery(database, {
      endpointId,
      type: "store.connected",
      subject: "lp_1",
      organizationId: null,
      data: { connectionId: "c1" },
    });
    const sent: WebhookRequest[] = [];
    const process = createPartnerWebhookProcessor({
      database,
      cipher,
      allowPrivateUrls: true,
      now: () => now,
      sendRequest: async (request) => {
        sent.push(request);
        return 200;
      },
    });

    await process();

    const request = sent.find((item) => item.headers["SellBridge-Event-Id"] === id);
    expect(request).toBeDefined();
    const timestamp = Number(request?.headers["SellBridge-Timestamp"]);
    expect(timestamp).toBe(Math.floor(now.getTime() / 1000));
    expect(request?.headers["SellBridge-Signature"]).toBe(
      signPartnerEvent({
        secret,
        eventId: id,
        timestampInSeconds: timestamp,
        rawBody: request?.body ?? "",
      }),
    );
    expect(JSON.parse(request?.body ?? "{}")).toMatchObject({
      id,
      type: "store.connected",
      subject: "lp_1",
      data: { connectionId: "c1" },
    });
    expect(request?.timeoutMilliseconds).toBe(5_000);
    expect((await statusOf(id))?.status).toBe("delivered");
  });

  it("schedules a retry one minute later when the partner answers an error", async () => {
    const id = await insertPartnerDelivery(database, {
      endpointId,
      type: "setup.completed",
      subject: "lp_2",
      organizationId: null,
      data: {},
    });
    const process = createPartnerWebhookProcessor({
      database,
      cipher,
      allowPrivateUrls: true,
      now: () => now,
      sendRequest: async () => 503,
    });

    await process();

    const stored = await statusOf(id);
    expect(stored?.status).toBe("pending");
    expect(stored?.attempts).toBe(1);
    expect(stored?.nextAttemptAt.toISOString()).toBe("2030-01-01T00:01:00.000Z");
  });
});
