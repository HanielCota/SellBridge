import { FREE_SALE_LIMIT, type BillingPlan } from "@sellbridge/shared/billing";
import { recommendedPlan } from "@/features/billing/plan-choice";
import {
  daysUntil,
  freeSalesLeft,
  upgradeNudge,
  type UpgradeNudge,
} from "@/features/billing/plan-pitch";
import { currentPlanOf, paymentToFix, usesCourtesyPlan, type BillingData } from "./billing-data";

/** What the top of the subscription page is about, from the most urgent to the calmest. */
export type HeroState =
  | { kind: "off" }
  | { kind: "courtesy"; plan: BillingPlan | null }
  | { kind: "pay"; plan: BillingPlan | null }
  | { kind: "plan"; plan: BillingPlan; nudge: UpgradeNudge | null }
  | { kind: "free"; salesUsed: number; salesLeft: number; offer: BillingPlan }
  | { kind: "transition"; until: string; daysLeft: number; offer: BillingPlan }
  | { kind: "choose"; offer: BillingPlan };

/** A fee waits: unpaid, a Pix subscription not paid yet, or the difference of an upgrade. */
export function needsPayment(data: BillingData): boolean {
  const { subscription } = data;
  if (subscription === null) return false;
  const waiting = subscription.status === "incomplete" && subscription.hasSubscription;
  return paymentToFix(data) || waiting || subscription.upgradePlan !== null;
}

export function heroState(data: BillingData, now: Date = new Date()): HeroState {
  if (!data.enabled) return { kind: "off" };
  const current = currentPlanOf(data);
  if (usesCourtesyPlan(data)) return { kind: "courtesy", plan: current };
  if (needsPayment(data)) return { kind: "pay", plan: current };
  if (current !== null) {
    return { kind: "plan", plan: current, nudge: upgradeNudge(current, data.usage) };
  }
  const offer = recommendedPlan(data.usage);
  const { access } = data;
  if (access.kind === "free") {
    const salesLeft = freeSalesLeft(access.salesUsed, FREE_SALE_LIMIT);
    return { kind: "free", salesUsed: access.salesUsed, salesLeft, offer };
  }
  if (access.kind === "transition") {
    const daysLeft = daysUntil(access.until, now);
    return { kind: "transition", until: access.until, daysLeft, offer };
  }
  return { kind: "choose", offer };
}
