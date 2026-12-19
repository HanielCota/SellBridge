import { FREE_SALE_LIMIT } from "@sellbridge/shared/billing";
import { formatCents } from "@sellbridge/shared/money";
import type { FeeCheckTotals } from "@sellbridge/shared/platform-fee-check";
import { NEAR_FREE_SALE_LIMIT } from "@sellbridge/shared/platform-revenue";
import { AdminPanel, AdminStats, type AdminStat } from "@/components/admin-console";
import { centsComparison, countComparison } from "@/features/admin-platform-fee/revenue-comparison";
import type { PlatformRevenue } from "@/features/admin-platform-fee/revenue-view";
import { FreeLimitTable } from "./free-limit-table";
import { SubscriberTable } from "./subscriber-table";

const count = new Intl.NumberFormat("pt-BR");

function paymentsWord(total: number): string {
  return total === 1 ? "1 mensalidade" : `${count.format(total)} mensalidades`;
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
  const totalCents = feeTotals.receivedFeeCents + plans.receivedCents;
  const previousTotalCents = revenue.previousFeeReceivedCents + plans.previousReceivedCents;
  const stats: AdminStat[] = [
    {
      key: "total",
      label: "Receita no período",
      value: formatCents(totalCents),
      hint: centsComparison(totalCents, previousTotalCents),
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
      hint: `${paymentsWord(plans.chargeCount)} · ${centsComparison(plans.receivedCents, plans.previousReceivedCents)}`,
    },
    {
      key: "new",
      label: "Novos assinantes",
      value: count.format(plans.newSubscribers),
      hint: subscribersWord(revenue.subscribers.total),
    },
  ];
  return <AdminStats stats={stats} label="Receita do SellBridge no período" />;
}

/** What the resellers sold in the period, against the period before. */
export function SalesStats({ sales }: { sales: PlatformRevenue["sales"] }) {
  const { current, previous } = sales;
  const stats: AdminStat[] = [
    {
      key: "sold",
      label: "Vendas das revendedoras",
      value: formatCents(current.totalCents),
      hint: centsComparison(current.totalCents, previous.totalCents),
    },
    {
      key: "orders",
      label: "Pedidos",
      value: count.format(current.orderCount),
      hint: countComparison(current.orderCount, previous.orderCount),
    },
    {
      key: "resellers",
      label: "Revendedoras que venderam",
      value: count.format(current.resellerCount),
      hint: countComparison(current.resellerCount, previous.resellerCount),
    },
  ];
  return <AdminStats stats={stats} label="Vendas das revendedoras no período" />;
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
