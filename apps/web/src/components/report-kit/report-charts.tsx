import type { ReactNode } from "react";
import type { ReportChart } from "@/features/report-kit/report-model";
import { GroupedBarsChart, HistogramChart, SplitChart } from "./bar-charts";
import { HeatmapChart, RatingChart } from "./rating-heatmap-charts";
import { ReportCard } from "./report-card";
import { TrendChart } from "./trend-chart";

export function chartTitle(chart: ReportChart): string {
  return chart.kind === "heatmap" ? chart.heatmap.title : chart.title;
}

function ChartBody({ chart, showValues }: { chart: ReportChart; showValues: boolean }) {
  if (chart.kind === "grouped_bars") {
    return <GroupedBarsChart items={chart.items} format={chart.format} showValues={showValues} />;
  }
  if (chart.kind === "trend") {
    return (
      <TrendChart
        points={chart.points}
        format={chart.format}
        target={chart.target}
        showValues={showValues}
      />
    );
  }
  if (chart.kind === "histogram") {
    return (
      <HistogramChart
        buckets={chart.buckets}
        median={chart.median}
        percentile90={chart.percentile90}
        showValues={showValues}
      />
    );
  }
  if (chart.kind === "split") {
    return <SplitChart rows={chart.rows} />;
  }
  if (chart.kind === "rating") {
    return <RatingChart average={chart.average} counts={chart.counts} />;
  }
  return <HeatmapChart heatmap={chart.heatmap} />;
}

/** One chart in its card; `actions` sit on the right of the title (the values switch). */
export function ChartCard({
  chart,
  showValues,
  actions,
}: {
  chart: ReportChart;
  showValues: boolean;
  actions?: ReactNode;
}) {
  return (
    <ReportCard title={chartTitle(chart)} note={chart.note} actions={actions}>
      <ChartBody chart={chart} showValues={showValues} />
    </ReportCard>
  );
}
