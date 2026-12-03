import { BILLING_PLANS, FREE_SALE_LIMIT } from "@sellbridge/shared/billing";
import { freeSalesStanding } from "@sellbridge/shared/platform-revenue";
import type { AdminTone } from "@/components/admin-console";
import { formatShortDate } from "@/lib/relative-time";

export interface RevenueSituation {
  label: string;
  tone: AdminTone;
}

/** The plan's name as resellers see it on the plans page ("Start"). */
export function planName(planId: string): string {
  return BILLING_PLANS.find((plan) => plan.id === planId)?.name ?? planId;
}

/** "2026-11-05" as "05/11/2026"; a dash when the account never paid. */
export function calendarDay(isoDate: string | null): string {
  if (isoDate === null) {
    return "—";
  }
  const [year, month, day] = isoDate.split("-");
  return `${day}/${month}/${year}`;
}

/** Whether a subscriber is up to date, late (still in its grace) or leaving at the month's end. */
export function subscriberSituation(subscriber: {
  status: string;
  cancelAtPeriodEnd: boolean;
  periodEnd: Date | null;
}): RevenueSituation {
  if (subscriber.status === "past_due") {
    return { label: "Mensalidade atrasada", tone: "danger" };
  }
  if (subscriber.cancelAtPeriodEnd && subscriber.periodEnd !== null) {
    return { label: `Cancela em ${formatShortDate(subscriber.periodEnd)}`, tone: "warning" };
  }
  return { label: "Em dia", tone: "success" };
}

/** Where a reseller with no plan stands: about to run out, or out and unable to sell. */
export function freeLimitSituation(salesUsed: number): RevenueSituation & { detail: string } {
  if (freeSalesStanding(salesUsed) === "reached") {
    return {
      label: `Usou as ${FREE_SALE_LIMIT} grátis`,
      tone: "danger",
      detail: "Só volta a vender depois de assinar um plano.",
    };
  }
  const left = FREE_SALE_LIMIT - salesUsed;
  return {
    label: `Usou ${salesUsed} de ${FREE_SALE_LIMIT}`,
    tone: "warning",
    detail: left === 1 ? "Falta 1 venda grátis." : `Faltam ${left} vendas grátis.`,
  };
}
