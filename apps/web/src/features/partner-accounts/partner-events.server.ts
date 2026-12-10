import type { DatabaseExecutor } from "@sellbridge/database/client";
import { enqueuePartnerEvent } from "@/features/partner-webhooks/enqueue.server";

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

/** Writes the account event to the partner webhook outbox, in the caller's transaction. */
export const enqueuePartnerAccountEvent: EnqueuePartnerEvent = enqueuePartnerEvent;
