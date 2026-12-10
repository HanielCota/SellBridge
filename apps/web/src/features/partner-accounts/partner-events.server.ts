import type { DatabaseExecutor } from "@sellbridge/database/client";
import { logger } from "@sellbridge/shared/logger";

/** The account events of the Loja Pronta contract (section 3). */
export type PartnerAccountEventType =
  "account.created" | "account.linked" | "account.confirmed" | "account.needs_support";

export interface PartnerAccountEvent {
  type: PartnerAccountEventType;
  subject: string;
  organizationId: string | null;
  data: Record<string, unknown>;
}

/** Same signature as `enqueuePartnerEvent` of the partner webhooks feature (contract, section 3). */
export type EnqueuePartnerEvent = (
  executor: DatabaseExecutor,
  event: PartnerAccountEvent,
) => Promise<void>;

/**
 * Stands in for `enqueuePartnerEvent` until the partner webhooks feature lands; then this becomes
 * a re-export of it. Logs only the event type, never the subject or data.
 */
export const enqueuePartnerAccountEvent: EnqueuePartnerEvent = async (_executor, event) => {
  logger.info("partner_accounts.event_not_delivered", { type: event.type });
};
