import { FREE_SALE_LIMIT } from "@sellbridge/shared/billing";
import { formatCents } from "@sellbridge/shared/money";
import type { FeeCheckTotals } from "@sellbridge/shared/platform-fee-check";
import { NEAR_FREE_SALE_LIMIT } from "@sellbridge/shared/platform-revenue";
import { AdminPanel, AdminStats, type AdminStat } from "@/components/admin-console";
import type { PlatformRevenue } from "@/features/admin-platform-fee/revenue-view";
import { FreeLimitTable } from "./free-limit-table";
import { SubscriberTable } from "./subscriber-table";

const count = new Intl.NumberFormat("pt-BR");

function paymentsWord(total: number): string {
  return total === 1 ? "1 mensalidade paga" : `${count.format(total)} mensalidades pagas`;
}

function subscribersWord(total: number): string {
  return total === 1 ? "1 assina hoje" : `${count.format(total)} assinam hoje`;
}

/** The period's money: the 4% that arrived, the plans paid, and the new subscribers. */
export function RevenueStats({
  revenue,
  feeTotals,
}: {
  revenue: PlatformRevenue;
  feeTotals: FeeCheckTotals;
}) {
  const { plans } = revenue;
  const stats: AdminStat[] = [
    {
      key: "total",
      label: "Entrou no período",
      value: formatCents(feeTotals.receivedFeeCents + plans.receivedCents),
      hint: "Taxa de 4% recebida e planos pagos",
    },
    {
      key: "fee",
      label: "Taxa de 4% recebida",
      value: formatCents(feeTotals.receivedFeeCents),
      hint: `${formatCents(feeTotals.awaitingFeeCents)} ainda a receber`,
    },
    {
      key: "plans",
      label: "Planos pagos",
      value: formatCents(plans.receivedCents),
      hint: paymentsWord(plans.chargeCount),
    },
    {
      key: "new",
      label: "Novos assinantes",
      value: count.format(plans.newSubscribers),
      hint: subscribersWord(revenue.subscribers.total),
    },
  ];
  return <AdminStats stats={stats} label="O que entrou no período" />;
}

export function SubscribersPanel({ subscribers }: { subscribers: PlatformRevenue["subscribers"] }) {
  const shown = subscribers.lines.length;
  const description =
    shown < subscribers.total
      ? `Os ${count.format(shown)} mais recentes. Os atrasados ainda estão no prazo para pagar.`
      : "Os mais recentes primeiro. Os atrasados ainda estão no prazo para pagar.";
  return (
    <AdminPanel
      title="Assinantes"
      count={subscribers.total}
      description={description}
      flush={shown > 0}
    >
      {shown === 0 ? (
        <p>Nenhum revendedor assina um plano ainda.</p>
      ) : (
        <SubscriberTable subscribers={subscribers.lines} />
      )}
    </AdminPanel>
  );
}

export function FreeLimitPanel({
  nearFreeLimit,
}: {
  nearFreeLimit: PlatformRevenue["nearFreeLimit"];
}) {
  const shown = nearFreeLimit.lines.length;
  const description = nearFreeLimit.hasMore
    ? `Os ${count.format(shown)} que mais usaram. Revendedores sem plano a partir de ${NEAR_FREE_SALE_LIMIT} vendas grátis.`
    : `Revendedores sem plano a partir de ${NEAR_FREE_SALE_LIMIT} vendas grátis: é a hora de oferecer um plano.`;
  return (
    <AdminPanel
      title="Perto do limite das vendas grátis"
      count={shown}
      description={description}
      flush={shown > 0}
    >
      {shown === 0 ? (
        <p>{`Nenhum revendedor sem plano perto das ${FREE_SALE_LIMIT} vendas grátis.`}</p>
      ) : (
        <FreeLimitTable resellers={nearFreeLimit.lines} />
      )}
    </AdminPanel>
  );
}
