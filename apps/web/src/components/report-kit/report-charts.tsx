import type { ReportChart } from "@/features/report-kit/report-model";
import { GroupedBarsChart, HistogramChart, SplitChart } from "./bar-charts";
import { CalendarChart } from "./calendar-chart";
import { HeatmapChart, RatingChart } from "./rating-heatmap-charts";
import { RevealOnView } from "@/components/motion/reveal-on-view";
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
  if (chart.kind === "calendar") {
    return <CalendarChart fromDate={chart.fromDate} toDate={chart.toDate} days={chart.days} />;
  }
  return <HeatmapChart heatmap={chart.heatmap} />;
}

/** One chart in its card. */
export function ChartCard({ chart, showValues }: { chart: ReportChart; showValues: boolean }) {
  return (
    <ReportCard title={chartTitle(chart)} note={chart.note}>
      <RevealOnView>
        <ChartBody chart={chart} showValues={showValues} />
      </RevealOnView>
    </ReportCard>
  );
}
