import type { SalesSummary } from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import { pluralize } from "@/components/catalog/bulk-publish-parts";

export interface StatementFigure {
  readonly label: string;
  readonly value: string;
  readonly detail: string;
}

/** Profit with its sign, as each statement row shows it ("+R$ 12,90"). */
function signedCents(cents: number): string {
  if (cents > 0) {
    return `+${formatCents(cents)}`;
  }
  return formatCents(cents);
}

function salesDetail(summary: SalesSummary): string {
  if (summary.averageTicketCents === null) {
    return "Nenhuma venda paga";
  }
  return `Média de ${formatCents(summary.averageTicketCents)} por venda`;
}

function cancelledDetail(summary: SalesSummary): string {
  if (summary.refundCents > 0) {
    return `${formatCents(summary.refundCents)} devolvidos ao comprador`;
  }
  return "Nenhum dinheiro devolvido";
}

function unpaidDetail(summary: SalesSummary): string {
  if (summary.unpaidOrders === 0) {
    return "Nenhum pedido esperando";
  }
  return `${formatCents(summary.unpaidTotalCents)} que ainda não contam`;
}

/** The period's figures after the profit: sales, cancellations and orders still unpaid. */
export function statementFigures(summary: SalesSummary): StatementFigure[] {
  return [
    {
      label: "Vendas",
      value: String(summary.orders),
      detail: salesDetail(summary),
    },
    {
      label: "Cancelados",
      value: String(summary.cancelledOrders),
      detail: cancelledDetail(summary),
    },
    {
      label: "Aguardando pagamento",
      value: String(summary.unpaidOrders),
      detail: unpaidDetail(summary),
    },
  ];
}

function FigureTile({ figure }: { figure: StatementFigure }) {
  return (
    <div className="min-w-0 p-4">
      <dt className="text-footnote text-muted-foreground">{figure.label}</dt>
      <dd className="font-heading text-2xl leading-tight font-semibold tracking-tight tabular-nums">
        {figure.value}
      </dd>
      <dd className="truncate text-footnote text-muted-foreground">{figure.detail}</dd>
    </div>
  );
}

function ProfitTile({ summary }: { summary: SalesSummary }) {
  return (
    <div className="min-w-0 rounded-2xl bg-brand/10 p-4">
      <dt className="text-footnote font-medium text-brand-text">Seu lucro</dt>
      <dd className="font-heading text-3xl leading-tight font-semibold tracking-tight tabular-nums">
        {signedCents(summary.profitCents)}
      </dd>
      <dd className="truncate text-footnote text-muted-foreground">
        de {formatCents(summary.revenueCents)} em {pluralize(summary.orders, "venda", "vendas")}
      </dd>
    </div>
  );
}

/** What the listed period adds up to, above the order-by-order statement. */
export function StatementTotals({ summary }: { summary: SalesSummary }) {
  return (
    <section aria-label="Totais do período" className="surface-card rounded-3xl bg-card p-2">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_repeat(3,minmax(0,1fr))] lg:items-center">
        <ProfitTile summary={summary} />
        {statementFigures(summary).map((figure) => (
          <FigureTile key={figure.label} figure={figure} />
        ))}
      </dl>
    </section>
  );
}
