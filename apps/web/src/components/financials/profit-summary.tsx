import { Cancel01Icon, InformationCircleIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icons/icon";
import type { SalesSummary } from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import type { ComponentProps } from "react";
import { CashFlowChart } from "@/components/reports/cash-flow-chart";
import { PENDING_COST_HINT } from "@/components/reports/pending-cost";
import { Hint as AppHint } from "@/components/ui/hint";
import { formatDayHeading } from "@/features/reports/financial-rows";
import { cn } from "@/lib/utils";

const FEES_HINT =
  "Taxas do marketplace sobre a venda, com o frete que você pagou ao Mercado Livre.";

const EARLIER_HINT =
  "Uma venda paga num mês e cancelada ou devolvida no outro fica como venda no mês do pagamento e sai do mês do cancelamento, como no extrato do Mercado Livre. Assim um mês que já acabou não muda.";

function ordersLine(summary: SalesSummary): string {
  const parts = [`${summary.orders} ${summary.orders === 1 ? "pedido" : "pedidos"}`];
  if (summary.cancelledOrders > 0) {
    parts.push(
      `${summary.cancelledOrders} ${summary.cancelledOrders === 1 ? "cancelado" : "cancelados"}`,
    );
  }
  if (summary.returnCents > 0) {
    parts.push(`${formatCents(summary.returnCents)} devolvidos`);
  }
  if (summary.pendingCostOrders > 0) {
    parts.push(`${summary.pendingCostOrders} sem custo informado`);
  }
  return parts.join(" · ");
}

/** An amount in the sentence, underlined in its part's color so it maps to the money it names. */
function Amount({
  cents,
  color,
  strong = false,
}: {
  cents: number;
  color: string;
  strong?: boolean;
}) {
  return (
    <span
      className={cn(
        "border-b-2 pb-px font-semibold whitespace-nowrap tabular-nums",
        color,
        strong && "text-brand-text",
      )}
    >
      {formatCents(cents)}
    </span>
  );
}

/** A small "i" beside a word; the explanation opens on hover or focus, never in the way. */
function Hint({ label, children }: { label: string; children: string }) {
  return (
    <AppHint label={children}>
      <button
        type="button"
        aria-label={label}
        // Drawn at the icon's size so it hugs the word; the invisible ::after keeps a fair touch target.
        className="relative ml-1 inline-flex size-3 items-center justify-center rounded-full align-[-1px] text-muted-foreground/70 outline-none after:absolute after:-inset-2 hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <Icon icon={InformationCircleIcon} aria-hidden="true" className="size-3" weight="bold" />
      </button>
    </AppHint>
  );
}

/**
 * Sales of unknown cost, set apart before the costs: "R$ 120,00 de 1 venda ainda não tem custo e
 * ficou fora do lucro." Underlined dashed, in the gray of the chart's hatched layer.
 */
function PendingClause({ summary }: { summary: SalesSummary }) {
  const one = summary.pendingCostOrders === 1;
  return (
    <>
      <Amount
        cents={summary.pendingCostRevenueCents}
        color="border-dashed border-muted-foreground/60 text-foreground"
      />{" "}
      de {summary.pendingCostOrders} {one ? "venda" : "vendas"} ainda{" "}
      {one ? "não tem custo informado e está" : "não têm custo informado e estão"} sem lucro
      <Hint label={one ? "Por que ainda está sem lucro" : "Por que ainda estão sem lucro"}>
        {PENDING_COST_HINT}
      </Hint>
      .{" "}
    </>
  );
}

/**
 * Sales of an earlier period cancelled or returned in this one, taken off before the costs:
 * "Saíram R$ 100,00 de 1 venda de antes, cancelada ou devolvida no período."
 */
function EarlierClause({ summary, scope }: { summary: SalesSummary; scope: string }) {
  const one = summary.reversedEarlierOrders === 1;
  return (
    <>
      Saíram{" "}
      <Amount
        cents={summary.reversedEarlierRevenueCents}
        color="border-finance-refund text-foreground"
      />{" "}
      de {summary.reversedEarlierOrders} {one ? "venda" : "vendas"} de antes,{" "}
      {one ? "cancelada ou devolvida" : "canceladas ou devolvidas"} {scope}
      <Hint label="Por que uma venda antiga desconta agora">{EARLIER_HINT}</Hint>.{" "}
    </>
  );
}

/** Every sale has an unknown cost and nothing else moved: there is no "rest" to break down. */
function isOnlyPendingCost(summary: SalesSummary): boolean {
  return (
    summary.pendingCostRevenueCents === summary.revenueCents &&
    summary.refundCents === 0 &&
    summary.commissionCents === 0
  );
}

/**
 * Where the money went, said as a sentence instead of a second chart: each amount underlined
 * in the color of its part, adding up to what was left.
 */
function MoneySentence({ summary, scope }: { summary: SalesSummary; scope: string }) {
  const revenue = summary.revenueCents;
  // What the period's own sales brought in; earlier sales undone in it come off right after.
  const sold = revenue + summary.reversedEarlierRevenueCents;
  const hasEarlier = summary.reversedEarlierOrders > 0;
  const fees = summary.feeCents;
  const profit = summary.profitCents;
  if (revenue === 0 && summary.refundCents === 0 && summary.commissionCents === 0 && !hasEarlier) {
    return <p className="mt-3 text-sm text-muted-foreground">Nenhuma venda {scope}.</p>;
  }
  if (isOnlyPendingCost(summary)) {
    return (
      <p className="mt-3 text-sm leading-7 text-muted-foreground sm:text-subhead">
        Você vendeu <Amount cents={revenue} color="border-foreground/40 text-foreground" />.{" "}
        <PendingClause summary={summary} />
      </p>
    );
  }
  return (
    <p className="mt-3 text-sm leading-7 text-muted-foreground sm:text-subhead">
      Você vendeu <Amount cents={sold} color="border-foreground/40 text-foreground" />.{" "}
      {hasEarlier ? <EarlierClause summary={summary} scope={scope} /> : null}
      {summary.pendingCostOrders > 0 ? <PendingClause summary={summary} /> : null}
      {summary.pendingCostOrders > 0 || hasEarlier ? "Do restante, " : "Desse valor, "}
      <Amount cents={summary.costCents} color="border-finance-cost text-foreground" /> pagaram os
      produtos e <Amount cents={fees} color="border-finance-fee text-foreground" /> foram taxas
      <Hint label="O que entra em taxas">{FEES_HINT}</Hint>
      {summary.refundCents > 0 ? (
        <>
          , e <Amount cents={summary.refundCents} color="border-finance-refund text-foreground" />{" "}
          voltaram em reembolsos
        </>
      ) : null}
      .{" "}
      {profit < 0 ? (
        <span className="text-destructive">
          Os custos passaram as vendas em{" "}
          <span className="font-semibold tabular-nums">{formatCents(-profit)}</span>.
        </span>
      ) : (
        <>
          {summary.commissionCents > 0 ? (
            <>
              Com <Amount cents={summary.commissionCents} color="border-brand text-foreground" /> de
              comissões, sobraram{" "}
            </>
          ) : (
            "Sobraram "
          )}
          <Amount cents={profit} color="border-brand" strong /> para você.
        </>
      )}
    </p>
  );
}

/** Which orders the sentence covers, and the way back to the whole period while a day is picked. */
function FooterLine({
  summary,
  pickedDay,
  canPick,
  onClear,
}: {
  summary: SalesSummary;
  pickedDay: string | null;
  canPick: boolean;
  onClear: () => void;
}) {
  return (
    <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs text-muted-foreground">
      {/* "Hoje" depends on the clock, so server and browser may disagree right at midnight. */}
      <p suppressHydrationWarning>
        {pickedDay ? (
          <span className="font-medium text-foreground">{formatDayHeading(pickedDay)} · </span>
        ) : null}
        {ordersLine(summary)}
        <Hint label="O que não conta como venda">
          Aguardando pagamento, cancelados e devolvidos não entram na receita nem no lucro. Uma
          venda de antes cancelada ou devolvida no período sai da receita e do lucro dele.
        </Hint>
      </p>
      {pickedDay ? (
        <button
          type="button"
          onClick={onClear}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-muted py-1 pr-2 pl-3 text-xs font-medium text-foreground outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.97]"
        >
          Ver o período todo
          <Icon icon={Cancel01Icon} aria-hidden="true" className="size-3" weight="bold" />
        </button>
      ) : null}
      {!pickedDay && canPick ? (
        <span className="max-sm:hidden">Clique num dia do gráfico para ver só ele</span>
      ) : null}
    </div>
  );
}

type ChartProps = ComponentProps<typeof CashFlowChart>;

/**
 * The period in one card, the same chart as the dashboard's: the profit and its trend, the
 * chart with every kind and layer, and under it the arithmetic said in one sentence. Clicking
 * a day narrows the sentence and the statement below to that day.
 */
export function ProfitSummary({
  summary,
  pickedDay,
  onPickDay,
  chart,
}: {
  /** The whole period, or the picked day. */
  summary: SalesSummary;
  /** The day the summary is narrowed to, or null for the whole period. */
  pickedDay: string | null;
  onPickDay: (day: string | null) => void;
  chart: Omit<ChartProps, "pickedDate" | "onPickDate" | "footer">;
}) {
  return (
    <CashFlowChart
      {...chart}
      pickedDate={pickedDay}
      onPickDate={onPickDay}
      footer={
        <div className="mt-6 border-t border-border pt-5">
          <FooterLine
            summary={summary}
            pickedDay={pickedDay}
            canPick={chart.bucket === "day"}
            onClear={() => onPickDay(null)}
          />
          <MoneySentence summary={summary} scope={pickedDay ? "neste dia" : "no período"} />
        </div>
      }
    />
  );
}
