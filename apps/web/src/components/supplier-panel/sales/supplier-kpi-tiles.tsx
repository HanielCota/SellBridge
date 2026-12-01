import type { SupplierSalesPoint, SupplierSalesSummary } from "@sellbridge/database/repositories";
import type { ReactNode } from "react";
import { TERM_HINTS } from "@/components/icons/action-icons";
import {
  CompareSparkline,
  countValue,
  MONEY_VALUE,
  type KpiValueFormat,
} from "@/components/reports/compare-sparkline";
import { MoneyFigure, TrendTag } from "@/components/reports/figures";
import type { SupplierSalesSituation } from "@sellbridge/shared/supplier-panel-sales";
import { StatTile, type StatTileProps } from "@/components/reports/stat-tile";
import { buildKpiStory, type KpiMeasure } from "@/features/reports/kpi-story";
import { trendTagParts, type TrendTagParts } from "@/features/reports/trend-tone";
import {
  runningPeriodTrend,
  versusText,
} from "@/features/supplier-panel/sales/running-period-trend";
import {
  supplierAmountLabels,
  supplierTrendPolarity,
} from "@/features/supplier-panel/sales/amount-labels";

const count = new Intl.NumberFormat("pt-BR");

interface SupplierKpiSeries {
  points: readonly SupplierSalesPoint[];
  previousPoints: readonly SupplierSalesPoint[] | null;
  bucket: "hour" | "day" | "week";
  /** How many days the previous period starts before this one. */
  offsetDays: number;
}

interface SupplierKpiTilesProps extends SupplierKpiSeries {
  summary: SupplierSalesSummary;
  previous: SupplierSalesSummary;
  situation: SupplierSalesSituation;
  /** The period is still running: compared with the same days of the previous one. */
  running?: boolean;
  /** The grid; the home stacks the tiles beside its chart, the Vendas page lays them in a row. */
  className?: string;
  /** Name, number and change with a small line beside them, for the home column. */
  compact?: boolean;
}

/** A supplier tile: every one leads to the orders, the supplier's detail page. */
function KpiTile(props: Omit<StatTileProps, "link">) {
  return (
    <StatTile
      {...props}
      link={{
        to: "/fornecedor/painel/pedidos",
        spokenDestination: `Ver ${props.label.toLowerCase()} nos pedidos`,
      }}
    />
  );
}

function Count({ value }: { value: number }) {
  return <span className="font-semibold">{count.format(value)}</span>;
}

const ORDERS_VALUE = countValue({ one: "pedido", many: "pedidos" });
const UNITS_VALUE = countValue({ one: "unidade", many: "unidades" });

const RECEIVABLE: KpiMeasure<SupplierSalesPoint> = { amount: (point) => point.receivableCents };
const ORDERS: KpiMeasure<SupplierSalesPoint> = { amount: (point) => point.orders };
const UNITS: KpiMeasure<SupplierSalesPoint> = { amount: (point) => point.units };
const AVERAGE_ORDER: KpiMeasure<SupplierSalesPoint> = {
  amount: (point) => point.receivableCents,
  per: (point) => point.orders,
};

type TileShape = Pick<StatTileProps, "chart" | "trend" | "trendTone">;

/** The full compare chart under the figure, or only the period's line beside it when compact. */
function tileShape(
  series: SupplierKpiSeries & { compact: boolean },
  measure: KpiMeasure<SupplierSalesPoint>,
  parts: TrendTagParts | null,
  format: KpiValueFormat,
): TileShape {
  if (series.compact) {
    const story = buildKpiStory(series.points, null, measure, series.offsetDays);
    return { trend: story.map((point) => point.value ?? 0), trendTone: parts?.tone ?? "neutral" };
  }
  return { chart: tileChart(series, measure, parts, format) };
}

function tileChart(
  series: SupplierKpiSeries,
  measure: KpiMeasure<SupplierSalesPoint>,
  parts: TrendTagParts | null,
  format: KpiValueFormat,
): ReactNode {
  const story = buildKpiStory(series.points, series.previousPoints, measure, series.offsetDays);
  return (
    <CompareSparkline
      story={story}
      bucket={series.bucket}
      tone={parts?.tone ?? "neutral"}
      format={format}
    />
  );
}

function AverageFigure({ cents }: { cents: number | null }) {
  if (cents === null) {
    return <span className="font-semibold">—</span>;
  }
  return <MoneyFigure cents={cents} />;
}

/** The first tile's name and hint: the money to receive, or the money left out. */
function amountTileName(situation: SupplierSalesSituation) {
  const label = supplierAmountLabels(situation).amount;
  if (situation === "lost") {
    return {
      label,
      hint: "O que deixou de entrar com os pedidos cancelados ou devolvidos; veja os pedidos",
    };
  }
  return { label, hint: `${TERM_HINTS.supplierReceivable}; veja os pedidos`, isTerm: true };
}

/**
 * The reseller dashboard's tiles with the supplier's numbers (item 38): what it receives, the
 * orders, the pieces and the average order. They open the orders, the supplier's detail page.
 */
export function SupplierKpiTiles({
  summary,
  previous,
  situation,
  running = false,
  className = "grid gap-4 sm:grid-cols-2 xl:grid-cols-1",
  compact = false,
  ...series
}: SupplierKpiTilesProps) {
  const labels = supplierAmountLabels(situation);
  const polarity = supplierTrendPolarity(situation);
  const tag = (current: number | null, before: number | null) =>
    runningPeriodTrend(trendTagParts(current, before, polarity), running);
  const amount = tag(summary.receivableCents, previous.receivableCents);
  const orders = tag(summary.orders, previous.orders);
  const units = tag(summary.units, previous.units);
  const average = tag(summary.averageOrderCents, previous.averageOrderCents);
  // The compact column sits under the sentence that already names the comparison.
  const versus = compact ? undefined : versusText(running);
  const shapeSeries = { ...series, compact };
  return (
    <div className={className}>
      <KpiTile
        {...amountTileName(situation)}
        icon="wallet"
        figure={<MoneyFigure cents={summary.receivableCents} />}
        change={<TrendTag parts={amount} suffix={versus} />}
        {...tileShape(shapeSeries, RECEIVABLE, amount, MONEY_VALUE)}
      />
      <KpiTile
        label="Pedidos"
        icon="bag"
        hint="Ver os pedidos dos revendedores"
        figure={<Count value={summary.orders} />}
        change={<TrendTag parts={orders} suffix={versus} />}
        {...tileShape(shapeSeries, ORDERS, orders, ORDERS_VALUE)}
      />
      <KpiTile
        label={labels.units}
        icon="box"
        hint="Unidades dos seus produtos nos pedidos do período"
        figure={<Count value={summary.units} />}
        change={<TrendTag parts={units} suffix={versus} />}
        {...tileShape(shapeSeries, UNITS, units, UNITS_VALUE)}
      />
      <KpiTile
        label="Ticket médio"
        icon="chart"
        hint={`${TERM_HINTS.supplierAverageOrder}; veja os pedidos`}
        isTerm
        figure={<AverageFigure cents={summary.averageOrderCents} />}
        change={<TrendTag parts={average} suffix={versus} />}
        {...tileShape(shapeSeries, AVERAGE_ORDER, average, MONEY_VALUE)}
      />
    </div>
  );
}
