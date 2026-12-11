import type { DatabaseExecutor } from "@sellbridge/database/client";
import {
  findPartnerEndpointForSubject,
  insertPartnerDelivery,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";

/** Every event the Loja Pronta automatic flow sends (contract, section 3). */
export const PARTNER_EVENT_TYPES = [
  "account.created",
  "account.linked",
  "account.confirmed",
  "account.needs_support",
  "store.connected",
  "store.connection_failed",
  "setup.product_published",
  "setup.product_failed",
  "setup.completed",
  "setup.failed",
] as const;

export type PartnerEventType = (typeof PARTNER_EVENT_TYPES)[number];

export interface PartnerEvent {
  type: PartnerEventType;
  subject: string;
  organizationId: string | null;
  data: Record<string, unknown>;
}

/**
 * Writes a partner event to the outbox, in the caller's transaction, for the worker to send.
 * Does nothing when the partner has no webhook endpoint. Logs only the type, never the data.
 *
 * @param developerApiKeyId - The partner key that made the change, when known; otherwise the
 *   endpoint is found from the student's link.
 */
export async function enqueuePartnerEvent(
  executor: DatabaseExecutor,
  event: PartnerEvent,
  developerApiKeyId: string | null = null,
): Promise<void> {
  const endpoint = await findPartnerEndpointForSubject(executor, event.subject, developerApiKeyId);
  if (endpoint === null) {
    logger.info("partner_webhooks.no_endpoint", { type: event.type });
    return;
  }
  await insertPartnerDelivery(executor, {
    endpointId: endpoint.id,
    type: event.type,
    subject: event.subject,
    organizationId: event.organizationId,
    data: event.data,
  });
}
