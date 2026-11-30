import { ReportCard } from "@/components/report-kit/report-card";
import {
  topicBars,
  type ChangeTone,
  type TopicBar,
} from "@/features/admin-report/admin-report-view";
import type { ReportChart } from "@/features/report-kit/report-model";
import { cn } from "@/lib/utils";

const count = new Intl.NumberFormat("pt-BR");

const CHANGE_CLASS: Record<ChangeTone, string> = {
  up: "text-destructive",
  down: "text-brand-text",
  new: "text-muted-foreground",
  same: "text-muted-foreground",
};

function changeText(bar: TopicBar): string {
  if (bar.change === 0) {
    return "igual";
  }
  const sign = bar.change > 0 ? "+" : "−";
  return `${sign}${count.format(Math.abs(bar.change))}`;
}

function TopicRow({ bar }: { bar: TopicBar }) {
  return (
    <li className="grid grid-cols-[minmax(0,9rem)_1fr_3.5rem] items-center gap-3 text-sm sm:grid-cols-[minmax(0,13rem)_1fr_4rem]">
      <span>{bar.label}</span>
      <span aria-hidden="true" className="flex flex-col gap-1">
        <span
          className="h-2 rounded-full bg-[var(--chart-brand)]"
          style={{ width: `${bar.currentWidth}%` }}
        />
        <span
          className="h-2 rounded-full bg-[var(--chart-compare)] opacity-70"
          style={{ width: `${bar.previousWidth}%` }}
        />
      </span>
      <span className="text-right tabular-nums">
        <b className="block font-semibold">{count.format(bar.current)}</b>
        <span className={cn("text-xs", CHANGE_CLASS[bar.tone])}>
          {changeText(bar)}
          <span className="sr-only"> em relação aos {count.format(bar.previous)} de antes</span>
        </span>
      </span>
    </li>
  );
}

/** "Por tema": one row per topic with its full name, this period over the one before. */
export function TopicBarsCard({
  chart,
}: {
  chart: Extract<ReportChart, { kind: "grouped_bars" }>;
}) {
  const bars = topicBars(chart.items);
  return (
    <ReportCard title={chart.title} note={chart.note}>
      {bars.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum chamado no período.</p>
      ) : (
        <ul className="flex flex-col gap-3.5">
          {bars.map((bar) => (
            <TopicRow key={bar.label} bar={bar} />
          ))}
        </ul>
      )}
      <ul className="mt-4 flex gap-4 text-xs text-muted-foreground">
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2 rounded-full bg-[var(--chart-brand)]" />
          Este período
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2 rounded-full bg-[var(--chart-compare)]" />
          Período anterior
        </li>
      </ul>
    </ReportCard>
  );
}
