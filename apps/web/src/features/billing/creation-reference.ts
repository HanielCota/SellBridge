import { isBillingPlanId, type BillingPlanId } from "@sellbridge/shared/billing";
import { CREATION_REFERENCE } from "./pending-reference";

/** A creation at Asaas whose answer may have been lost: what it was for and since when. */
export interface PendingCreation {
  /** The reference sent to Asaas, inside the externalReference of what it created. */
  readonly reference: string;
  /** The plan it was for; null for a reservation saved before the plan was kept with it. */
  readonly planId: BillingPlanId | null;
  /** When it was reserved; null for a reservation saved before the time was kept with it. */
  readonly reservedAt: Date | null;
}

/** The pending reference saved before asking Asaas to create anything. */
export function creationReference(reference: string, planId: BillingPlanId, now: Date): string {
  return `${CREATION_REFERENCE}${reference}:${planId}:${now.getTime()}`;
}

/** The creation a pending reference waits on, or null when it waits on something else. */
export function pendingCreationOf(pendingReference: string | null): PendingCreation | null {
  if (pendingReference?.startsWith(CREATION_REFERENCE) !== true) return null;
  const [reference = "", planId = "", reservedAtInMs = ""] = pendingReference
    .slice(CREATION_REFERENCE.length)
    .split(":");
  const reservedAt = /^\d+$/.test(reservedAtInMs) ? new Date(Number(reservedAtInMs)) : null;
  return {
    reference,
    planId: isBillingPlanId(planId) ? planId : null,
    reservedAt: reservedAt === null || Number.isNaN(reservedAt.getTime()) ? null : reservedAt,
  };
}
