import type { SalesSummary } from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import { pluralize } from "@/components/catalog/bulk-publish-parts";

/** Profit with its sign, as each statement row shows it ("+R$ 12,90"). */
function signedCents(cents: number): string {
  if (cents > 0) {
    return `+${formatCents(cents)}`;
  }
  return formatCents(cents);
}

function salesPart(summary: SalesSummary): string {
  if (summary.orders === 0) {
    return "Nenhuma venda paga";
  }
  return `de ${formatCents(summary.revenueCents)} em ${pluralize(summary.orders, "venda", "vendas")}`;
}

function cancelledPart(summary: SalesSummary): string | null {
  if (summary.cancelledOrders === 0) {
    return null;
  }
  const cancelled = pluralize(summary.cancelledOrders, "cancelado", "cancelados");
  if (summary.refundCents > 0) {
    return `${cancelled} (${formatCents(summary.refundCents)} devolvidos ao comprador)`;
  }
  return cancelled;
}

function unpaidPart(summary: SalesSummary): string | null {
  if (summary.unpaidOrders === 0) {
    return null;
  }
  const waiting = pluralize(summary.unpaidOrders, "pedido aguardando", "pedidos aguardando");
  return `${waiting} pagamento (${formatCents(summary.unpaidTotalCents)} que ainda não contam)`;
}

/** The facts after the profit, in reading order; parts with nothing to say are left out. */
export function statementTotalParts(summary: SalesSummary): string[] {
  return [salesPart(summary), cancelledPart(summary), unpaidPart(summary)].filter(
    (part): part is string => part !== null,
  );
}

/**
 * What the listed period adds up to, in one line above the order-by-order statement: the full
 * figures live on the summary tab, so the list starts right away.
 */
export function StatementTotals({ summary }: { summary: SalesSummary }) {
  return (
    <section
      aria-label="Totais do período"
      className="surface-card flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-2xl bg-card px-4 py-3 text-sm text-muted-foreground"
    >
      <span className="whitespace-nowrap">
        Seu lucro{" "}
        <span className="font-heading text-lg font-semibold text-brand-text tabular-nums">
          {signedCents(summary.profitCents)}
        </span>
      </span>
      {statementTotalParts(summary).map((part) => (
        <span key={part} className="tabular-nums before:mr-3 before:content-['·']">
          {part}
        </span>
      ))}
    </section>
  );
}
