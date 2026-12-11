import type { Database } from "@sellbridge/database";
import {
  claimDuePartnerDeliveries,
  markPartnerDeliveryAttemptFailed,
  markPartnerDeliveryDelivered,
  type DuePartnerDelivery,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import { partnerFailureText } from "../lib/partner-webhook-failure-text.ts";
import { nextPartnerAttemptAt, signPartnerEvent } from "../lib/partner-webhook-signature.ts";
import { sendWebhookRequest, type SendWebhookRequest } from "../lib/webhook-http.ts";

export interface PartnerWebhookDependencies {
  database: Database;
  cipher: TokenCipher;
  /** WEBHOOK_ALLOW_PRIVATE_URLS: the local demo receiver lives on 127.0.0.1. */
  allowPrivateUrls: boolean;
  sendRequest?: SendWebhookRequest;
  now?: () => Date;
}

const BATCH_SIZE = 25;
const REQUEST_TIMEOUT_MILLISECONDS = 5_000;
const LEASE_MILLISECONDS = 2 * 60 * 1000;
const USER_AGENT = "SellBridge-Partner-Webhooks/1.0";

type AttemptResult =
  { ok: true; statusCode: number } | { ok: false; statusCode: number | null; error: string };

/** The envelope Loja Pronta receives (contract, section 3). */
export function partnerEnvelope(delivery: DuePartnerDelivery): string {
  return JSON.stringify({
    id: delivery.id,
    type: delivery.type,
    createdAt: delivery.createdAt.toISOString(),
    subject: delivery.subject,
    data: delivery.data,
  });
}

function failureText(error: unknown): string {
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return "timeout";
  }
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
  return typeof code === "string" ? code : "network_error";
}

async function attempt(
  dependencies: PartnerWebhookDependencies,
  delivery: DuePartnerDelivery,
  now: Date,
): Promise<AttemptResult> {
  try {
    const rawBody = partnerEnvelope(delivery);
    const timestampInSeconds = Math.floor(now.getTime() / 1000);
    const signature = signPartnerEvent({
      secret: dependencies.cipher.decrypt(delivery.secretEnc),
      eventId: delivery.id,
      timestampInSeconds,
      rawBody,
    });
    const statusCode = await (dependencies.sendRequest ?? sendWebhookRequest)({
      url: delivery.url,
      headers: {
        "content-type": "application/json",
        "user-agent": USER_AGENT,
        "SellBridge-Event-Id": delivery.id,
        "SellBridge-Timestamp": String(timestampInSeconds),
        "SellBridge-Signature": signature,
      },
      body: rawBody,
      timeoutMilliseconds: REQUEST_TIMEOUT_MILLISECONDS,
      allowPrivateUrls: dependencies.allowPrivateUrls,
    });
    if (statusCode >= 200 && statusCode < 300) {
      return { ok: true, statusCode };
    }
    return { ok: false, statusCode, error: `HTTP ${statusCode}` };
  } catch (error) {
    return { ok: false, statusCode: null, error: failureText(error) };
  }
}

async function deliverOne(
  dependencies: PartnerWebhookDependencies,
  delivery: DuePartnerDelivery,
  now: Date,
): Promise<boolean> {
  const result = await attempt(dependencies, delivery, now);
  const attempts = delivery.attempts + 1;
  if (result.ok) {
    await markPartnerDeliveryDelivered(dependencies.database, delivery.id, {
      attempts,
      statusCode: result.statusCode,
      now,
    });
    return true;
  }
  const nextAttemptAt = nextPartnerAttemptAt(attempts, now);
  await markPartnerDeliveryAttemptFailed(dependencies.database, delivery.id, {
    attempts,
    statusCode: result.statusCode,
    error: result.error,
    nextAttemptAt,
  });
  const gaveUp = nextAttemptAt === null;
  const log = gaveUp ? logger.error : logger.warn;
  log("partner_webhooks.attempt_failed", {
    deliveryId: delivery.id,
    type: delivery.type,
    attempts,
    statusCode: result.statusCode,
    error: result.error,
    gaveUp,
    reason: partnerFailureText({
      partnerName: delivery.partnerName,
      type: delivery.type,
      statusCode: result.statusCode,
      error: result.error,
      attempts,
      gaveUp,
    }),
  });
  return false;
}

/** Sends the due partner events once; a run every few seconds drains the outbox. */
export function createPartnerWebhookProcessor(dependencies: PartnerWebhookDependencies) {
  return async (): Promise<{ delivered: number; failed: number }> => {
    const now = (dependencies.now ?? (() => new Date()))();
    const due = await claimDuePartnerDeliveries(dependencies.database, {
      now,
      limit: BATCH_SIZE,
      leaseMilliseconds: LEASE_MILLISECONDS,
    });
    const results = await Promise.allSettled(
      due.map(async (delivery) => deliverOne(dependencies, delivery, now)),
    );
    const delivered = results.filter(
      (result) => result.status === "fulfilled" && result.value,
    ).length;
    for (const result of results) {
      if (result.status === "rejected") {
        logger.error("partner_webhooks.bookkeeping_failed", { error: result.reason });
      }
    }
    return { delivered, failed: due.length - delivered };
  };
}
