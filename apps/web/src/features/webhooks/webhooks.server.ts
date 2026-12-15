import {
  isKnownMarketplaceShop,
  recordWebhookEvent,
  type RecordWebhookInput,
} from "@sellbridge/database/repositories";
import { SHOPEE_IGNORED_TOPIC } from "@sellbridge/marketplaces";
import { withDeadline } from "@sellbridge/shared/deadline";
import { hasLoneSurrogate, parseJsonText, readTextWithin } from "@sellbridge/shared/http-body";
import { logger } from "@sellbridge/shared/logger";
import { marketplaceSchema } from "@sellbridge/shared/schemas";
import { database } from "@/lib/server/database";
import { withoutNul } from "@/lib/server/nul-character";
import { connectors, shopeeApiConfig } from "@/lib/server/marketplaces";
import { enqueueWebhookEvent } from "@/lib/server/queues";
import { canEnqueueMercadoLivreNotice } from "./mercado-livre-notice-gate.server";
import { createShopeeRejectionAlert } from "./rejection-alert";

const MAX_BODY_BYTES = 64 * 1024;
/**
 * Mercado Livre wants the 200 within 500 ms. The counter and enqueue share a deadline.
 * The event is already stored, and the sweeper enqueues it if this attempt never lands.
 */
const ENQUEUE_DEADLINE_MILLISECONDS = 300;
const recordShopeeRejection = createShopeeRejectionAlert();

function reply(status: number, body: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * POST /api/webhooks/:marketplace
 * 1. validates the signature/origin through the connector,
 * 2. stores the raw event once (idempotent by marketplace + event id),
 * 3. enqueues processing and answers immediately (Mercado Livre requires 200 in 500 milliseconds).
 */
export async function handleWebhook(request: Request, marketplaceParam: string | undefined) {
  const marketplace = marketplaceSchema.safeParse(marketplaceParam);
  if (!marketplace.success) {
    return reply(404, { error: "marketplace desconhecido" });
  }
  const rawBody = await readTextWithin(request, MAX_BODY_BYTES);
  if (rawBody === null) {
    return reply(413, { error: "payload muito grande" });
  }
  // Half of a UTF-16 pair on its own parses, but jsonb refuses it: a 400, not a 500.
  if (hasLoneSurrogate(parseJsonText(rawBody))) {
    return reply(400, { error: "notificação inválida" });
  }

  const verification = await connectors[marketplace.data].verifyWebhook({
    headers: request.headers,
    rawBody,
  });
  if (!verification.valid) {
    // Logged, not stored: the endpoint is public, and storing every forged or garbage post
    // would let anyone grow the events table without limit.
    logger.warn("webhook.rejected", { marketplace: marketplace.data, reason: verification.reason });
    if (marketplace.data === "shopee") {
      recordShopeeRejection(shopeeApiConfig.webhookUrl ?? "/api/webhooks/shopee");
    }
    return reply(401, { error: "notificação inválida" });
  }

  if (marketplace.data === "shopee" && verification.event.topic === SHOPEE_IGNORED_TOPIC) {
    return new Response(null, { status: 200 });
  }

  let canEnqueue: (() => Promise<boolean>) | undefined;
  if (marketplace.data === "mercado_livre") {
    const shopId = verification.event.externalShopId;
    if (
      shopId === null ||
      shopId.trim() === "" ||
      !(await isKnownMarketplaceShop(database, "mercado_livre", shopId))
    ) {
      // A 200 so Mercado Livre stops retrying; nothing stored or enqueued for a shop not ours.
      return reply(200, { status: "ignorado" });
    }
    canEnqueue = () => canEnqueueMercadoLivreNotice(request, shopId);
  }

  return acknowledgeValidEvent(
    {
      marketplace: marketplace.data,
      externalEventId: verification.event.externalEventId,
      topic: verification.event.topic,
      rawPayload: withoutNul(verification.event.payload),
      signatureValid: true,
    },
    canEnqueue,
  );
}

/** Logs instead of failing the reply: the stored event is recovered by the worker's sweeper. */
async function enqueueWithinDeadline(
  webhookEventId: string,
  canEnqueue?: () => Promise<boolean>,
): Promise<void> {
  async function enqueue(): Promise<void> {
    if (canEnqueue === undefined || (await canEnqueue())) {
      await enqueueWebhookEvent(webhookEventId);
    }
  }
  try {
    await withDeadline(enqueue(), ENQUEUE_DEADLINE_MILLISECONDS, "enqueue do webhook");
  } catch (error) {
    logger.error("webhook.enqueue_failed", { webhookEventId, error });
  }
}

/**
 * Stores a verified event before attempting to enqueue it. Pending duplicates can be enqueued
 * again if the first attempt was lost, and the job ID keeps a live job from running twice.
 */
async function acknowledgeValidEvent(
  input: RecordWebhookInput,
  canEnqueue?: () => Promise<boolean>,
): Promise<Response> {
  const recorded = await recordWebhookEvent(database, input);
  if (recorded.status === "duplicate" && !recorded.pending) {
    return acknowledge(input.marketplace, "duplicado");
  }

  await enqueueWithinDeadline(recorded.id, canEnqueue);
  return acknowledge(input.marketplace, recorded.status === "created" ? "recebido" : "duplicado");
}

function acknowledge(marketplace: string, status: string) {
  return marketplace === "shopee" ? new Response(null, { status: 200 }) : reply(200, { status });
}
