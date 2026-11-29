import { BILLING_PLANS, type BillingPlan } from "@sellbridge/shared/billing";
import { formatCents } from "@sellbridge/shared/money";
import type { BillingUsage } from "./plan-choice";

/** From this share of a limit on, the page suggests the next plan up. */
export const UPGRADE_NUDGE_RATIO = 0.8;

const integer = new Intl.NumberFormat("pt-BR");

export interface UsageMeter {
  label: string;
  used: number;
  limit: number | null;
  /** 0 to 1; null when there is no ceiling to measure against. */
  ratio: number | null;
}

function meterRatio(used: number, limit: number | null): number | null {
  if (limit === null || limit <= 0) return null;
  return Math.min(used / limit, 1);
}

/** Stores and listings against the plan ceilings, ready for a progress bar. */
export function usageMeters(usage: BillingUsage, limits: BillingUsage | null): UsageMeter[] {
  const storeLimit = limits === null ? null : limits.stores;
  const listingLimit = limits === null ? null : limits.listings;
  return [
    {
      label: "Lojas conectadas",
      used: usage.stores,
      limit: storeLimit,
      ratio: meterRatio(usage.stores, storeLimit),
    },
    {
      label: "Anúncios",
      used: usage.listings,
      limit: listingLimit,
      ratio: meterRatio(usage.listings, listingLimit),
    },
  ];
}

/** "1 loja", "3 lojas": the Essencial holds a single store, so the label follows the number. */
export function storesLabel(amount: number): string {
  return `${integer.format(amount)} ${amount === 1 ? "loja" : "lojas"}`;
}

export function listingsLabel(amount: number): string {
  return `${integer.format(amount)} ${amount === 1 ? "anúncio" : "anúncios"}`;
}

/** "3 de 5" or just "3" when there is no ceiling. */
export function meterValueLabel(meter: UsageMeter): string {
  if (meter.limit === null) return integer.format(meter.used);
  return `${integer.format(meter.used)} de ${integer.format(meter.limit)}`;
}

/** The plan right above this one; null for the largest. */
export function nextPlanUp(plan: BillingPlan): BillingPlan | null {
  const index = BILLING_PLANS.findIndex((candidate) => candidate.id === plan.id);
  if (index < 0) return null;
  return BILLING_PLANS[index + 1] ?? null;
}

export interface UpgradeNudge {
  plan: BillingPlan;
  /** Which limit is closest to full, in the reseller's words. */
  reason: string;
}

/**
 * The next plan up once the account uses most of a limit of its current plan. Null while there is
 * room, or when it already has the largest plan.
 */
export function upgradeNudge(current: BillingPlan, usage: BillingUsage): UpgradeNudge | null {
  const next = nextPlanUp(current);
  if (next === null) return null;
  const listingRatio = usage.listings / current.listings;
  const storeRatio = usage.stores / current.stores;
  if (listingRatio < UPGRADE_NUDGE_RATIO && storeRatio < UPGRADE_NUDGE_RATIO) return null;
  const reason =
    listingRatio >= storeRatio
      ? `Você já usa ${percentLabel(listingRatio)} dos anúncios do ${current.name}.`
      : `Você já usa ${percentLabel(storeRatio)} das lojas do ${current.name}.`;
  return { plan: next, reason };
}

function percentLabel(ratio: number): string {
  return `${Math.min(Math.round(ratio * 100), 100)}%`;
}

/** What one listing costs a month on this plan: "R$ 0,20". */
export function pricePerListingLabel(priceCents: number, listings: number): string {
  if (listings <= 0) {
    throw new RangeError(`A plan needs at least one listing: ${listings}`);
  }
  return formatCents(Math.round(priceCents / listings));
}

/** Free sales left before a plan is needed; never below zero. */
export function freeSalesLeft(used: number, limit: number): number {
  return Math.max(limit - used, 0);
}

/** Whole days from now until an ISO date; zero once it has passed. */
export function daysUntil(isoDate: string, now: Date = new Date()): number {
  const end = new Date(isoDate).getTime();
  if (Number.isNaN(end)) {
    throw new RangeError(`Not a date: ${isoDate}`);
  }
  const dayMilliseconds = 86_400_000;
  return Math.max(Math.ceil((end - now.getTime()) / dayMilliseconds), 0);
}
