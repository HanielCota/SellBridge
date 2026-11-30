import type { SalesSummary } from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import { ChangeCell } from "@/components/report-kit/indicator-table";
import { ReportHeadlines } from "@/components/report-kit/report-headlines";
import { HintedText } from "@/components/ui/hint";
import type { ReportMetricRow } from "@/features/report-kit/report-model";
import {
  moneyBreakdown,
  summaryHeadlines,
  type MoneyPart,
  type MoneyPartKey,
} from "@/features/reports/money-breakdown";
import { cn } from "@/lib/utils";

const percentFormatter = new Intl.NumberFormat("pt-BR", {
  style: "percent",
  maximumFractionDigits: 1,
});

const PART_LOOK: Record<MoneyPartKey, { label: string; swatch: string; hint?: string }> = {
  cost: {
    label: "Produtos",
    swatch: "bg-finance-cost",
    hint: "O que você pagou aos fornecedores.",
  },
  fee: {
    label: "Taxas",
    swatch: "bg-finance-fee",
    hint: "Taxas do marketplace sobre a venda, com o frete que você pagou ao Mercado Livre.",
  },
  refund: { label: "Reembolsos", swatch: "bg-finance-refund" },
  pendingCost: {
    label: "Sem custo informado",
    swatch: "bg-muted-foreground/40",
    hint: "Vendas com produto sem custo cadastrado: entram na receita, mas ficam fora do lucro até o custo ser informado.",
  },
  commission: { label: "Comissões", swatch: "bg-brand/50" },
  profit: { label: "Lucro", swatch: "bg-brand" },
};

const COST_PARTS: ReadonlySet<MoneyPartKey> = new Set(["cost", "fee", "refund", "pendingCost"]);

/** Profit and commissions rising is good news; a cost rising only follows the sales, so stays neutral. */
function partRow(part: MoneyPart): ReportMetricRow {
  return {
    kind: "metric",
    label: PART_LOOK[part.key].label,
    base: null,
    count: part.cents,
    countFormat: "cents",
    rate: null,
    rateFormat: "rate",
    previous: part.previousCents,
    target: null,
    sense: COST_PARTS.has(part.key) ? "neutral" : "higher_is_better",
    indent: false,
  };
}

function SplitBar({ parts }: { parts: readonly MoneyPart[] }) {
  const shown = parts.filter((part) => part.cents > 0);
  const total = shown.reduce((sum, part) => sum + part.cents, 0);
  if (total <= 0) {
    return null;
  }
  return (
    <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
      {shown.map((part) => (
        <div
          key={part.key}
          className={cn(
            "h-full first:rounded-l-full last:rounded-r-full",
            PART_LOOK[part.key].swatch,
          )}
          style={{ width: `${(part.cents / total) * 100}%` }}
        />
      ))}
    </div>
  );
}

function PartRow({ part }: { part: MoneyPart }) {
  const look = PART_LOOK[part.key];
  const isLoss = part.key === "profit" && part.cents < 0;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto_4.5rem_7.5rem]">
      <span className="flex min-w-0 items-center gap-2 text-sm">
        <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-full", look.swatch)} />
        {look.hint === undefined ? (
          <span className={cn(part.key === "profit" && "font-semibold")}>
            {isLoss ? "Prejuízo" : look.label}
          </span>
        ) : (
          <HintedText
            label={look.hint}
            className="underline decoration-muted-foreground/50 decoration-dotted underline-offset-4"
          >
            {look.label}
          </HintedText>
        )}
      </span>
      <span
        className={cn(
          "text-right text-sm font-semibold tabular-nums",
          isLoss && "text-destructive",
        )}
      >
        {formatCents(isLoss ? -part.cents : part.cents)}
      </span>
      <span className="text-right text-footnote text-muted-foreground tabular-nums max-sm:col-start-1 max-sm:text-left">
        {part.shareOfRevenue === null
          ? "—"
          : percentFormatter.format(Math.abs(part.shareOfRevenue))}
      </span>
      <span className="text-right">
        <ChangeCell row={partRow(part)} />
      </span>
    </li>
  );
}

function WhereMoneyWent({ current, previous }: { current: SalesSummary; previous: SalesSummary }) {
  const parts = moneyBreakdown(current, previous);
  return (
    <section
      aria-labelledby="money-split-title"
      className="surface-card flex flex-col gap-4 rounded-3xl bg-card p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="money-split-title" className="text-subhead font-semibold">
          Para onde foi o dinheiro
        </h2>
        <p className="text-footnote text-muted-foreground">
          Valor, parte das vendas e mudança vs. período anterior
        </p>
      </div>
      <SplitBar parts={parts} />
      <ul className="divide-y divide-border">
        {parts.map((part) => (
          <PartRow key={part.key} part={part} />
        ))}
      </ul>
    </section>
  );
}

/**
 * The period at a glance, above the chart: the four figures that matter compared with the period
 * before, and the revenue split into where it went.
 */
export function MoneyOverview({
  current,
  previous,
}: {
  current: SalesSummary;
  previous: SalesSummary;
}) {
  return (
    <div className="space-y-4">
      <ReportHeadlines rows={summaryHeadlines(current, previous)} />
      <WhereMoneyWent current={current} previous={previous} />
    </div>
  );
}
