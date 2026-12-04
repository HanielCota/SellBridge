import {
  isPlatformFeeProblem,
  PLATFORM_FEE_PROBLEM_TEXTS,
  PLATFORM_FEE_VERDICT_LABELS,
  type FeeCheckTotals,
  type PlatformFeeVerdict,
} from "@sellbridge/shared/platform-fee-check";
import type { AdminTone } from "@/components/admin-console";

/** A parcel's or a supplier's situation: the pill's word and tone, and what to do when needed. */
export interface FeeCheckSituation {
  label: string;
  tone: AdminTone;
  /** What happened and what to do; null when nothing is to be done. */
  detail: string | null;
}

const VERDICT_TONES: Readonly<Record<PlatformFeeVerdict, AdminTone>> = {
  received: "success",
  awaiting: "info",
  no_fee: "neutral",
  returned: "neutral",
  missing: "danger",
  lower: "danger",
  cash: "danger",
  cancelled: "danger",
  blocked: "warning",
  refunded_unrecorded: "danger",
  unknown: "warning",
};

/** "2026-11-05" as "05/11/2026"; the day Asaas credited the share. */
function dayOf(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day}/${month}/${year}`;
}

/**
 * The situation of SellBridge's share of one parcel. Received shares carry the day Asaas
 * credited them; problems carry what to do.
 */
export function parcelFeeSituation(parcel: {
  verdict: PlatformFeeVerdict | null;
  splitCreditDate: string | null;
}): FeeCheckSituation {
  const { verdict } = parcel;
  if (verdict === null) {
    return {
      label: "Ainda não conferida",
      tone: "neutral",
      detail: "A conferência roda de hora em hora. Volte mais tarde.",
    };
  }
  const label = PLATFORM_FEE_VERDICT_LABELS[verdict];
  const tone = VERDICT_TONES[verdict];
  if (isPlatformFeeProblem(verdict)) {
    return { label, tone, detail: PLATFORM_FEE_PROBLEM_TEXTS[verdict] };
  }
  if (verdict === "received" && parcel.splitCreditDate !== null) {
    return { label: `Recebida em ${dayOf(parcel.splitCreditDate)}`, tone, detail: null };
  }
  return { label, tone, detail: null };
}

function parcelsWord(count: number): string {
  return count === 1 ? "1 parcela" : `${count} parcelas`;
}

/** A supplier's month at a glance: problems first, then parcels not checked yet. */
export function supplierFeeSituation(totals: FeeCheckTotals): FeeCheckSituation {
  if (totals.problemCount > 0) {
    return {
      label: `${parcelsWord(totals.problemCount)} com problema`,
      tone: "danger",
      detail: null,
    };
  }
  if (totals.uncheckedCount > 0) {
    return {
      label: `${parcelsWord(totals.uncheckedCount)} sem conferir`,
      tone: "neutral",
      detail: null,
    };
  }
  return { label: "Tudo certo", tone: "success", detail: null };
}

/**
 * What of the share reached or is reaching SellBridge's wallet, in cents; null before the check.
 * A cancelled share (cash, refund) carries its value in Asaas but never arrives: 0.
 */
export function arrivedFeeCents(parcel: {
  verdict: PlatformFeeVerdict | null;
  receivedFeeCents: number | null;
}): number | null {
  const { verdict } = parcel;
  if (verdict === null) {
    return null;
  }
  const arrives = verdict === "received" || verdict === "awaiting" || verdict === "lower";
  return arrives ? (parcel.receivedFeeCents ?? 0) : 0;
}
