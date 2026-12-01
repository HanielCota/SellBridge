import type { ModerationSummary } from "@sellbridge/database/repositories";
import { REVIEW_TAG_LABELS, reviewTagSchema, type ReviewTag } from "@sellbridge/shared/schemas";
import type { ReactNode } from "react";
import type { SummaryCardKey } from "@/features/admin-reviews/moderation-search";
import { changeCopy, formatRating } from "@/features/support/performance-format";
import { cn } from "@/lib/utils";

/*
 * The moderation page's three figures, in the report cards' look: the average with how it moved,
 * the low ratings and the complaint marked most. A click applies the matching filter.
 */

const count = new Intl.NumberFormat("pt-BR");

function toneOf(good: boolean | null): string {
  if (good === null) {
    return "text-muted-foreground";
  }
  return good ? "text-brand-text" : "text-destructive";
}

function SummaryCard({
  label,
  figure,
  change,
  active = false,
  onClick,
}: {
  label: string;
  figure: string;
  change: ReactNode;
  /** The card whose filter is in use is the one lit. */
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "surface-interactive flex min-h-32 min-w-0 flex-col gap-1 rounded-3xl p-5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        active ? "bg-brand/10" : "bg-card",
      )}
    >
      <span
        className={cn(
          "text-footnote",
          active ? "font-medium text-brand-text" : "text-muted-foreground",
        )}
      >
        {label}
      </span>
      <span className="font-heading text-2xl leading-tight font-semibold tracking-tight tabular-nums">
        {figure}
      </span>
      <span className="mt-auto text-footnote">{change}</span>
    </button>
  );
}

function ChangeLine({
  current,
  previous,
  kind,
  lowerIsBetter = false,
  previousText,
}: {
  current: number | null;
  previous: number | null;
  kind: "count" | "rating";
  lowerIsBetter?: boolean;
  previousText: string;
}) {
  const copy = changeCopy({ current, previous, kind, lowerIsBetter });
  if (copy === null) {
    return <span className="text-muted-foreground">sem período anterior para comparar</span>;
  }
  const arrow = { up: "↑", down: "↓", flat: "→" }[copy.direction];
  return (
    <span className="flex flex-col">
      <span className={cn("font-medium", toneOf(copy.good))}>
        {arrow} {copy.label}
      </span>
      <span className="text-xs text-muted-foreground">antes {previousText}</span>
    </span>
  );
}

function complaintTag(summary: ModerationSummary): ReviewTag | null {
  const parsed = reviewTagSchema.safeParse(summary.topComplaint?.tag);
  return parsed.success ? parsed.data : null;
}

function ComplaintCard({
  summary,
  active,
  onShowComplaint,
}: {
  summary: ModerationSummary;
  active: boolean;
  onShowComplaint: (tag: ReviewTag) => void;
}) {
  const tag = complaintTag(summary);
  const times = summary.topComplaint?.count ?? 0;
  return (
    <SummaryCard
      active={active}
      label="Reclamação mais marcada"
      figure={tag === null ? "Nenhuma" : REVIEW_TAG_LABELS[tag]}
      onClick={() => {
        if (tag !== null) {
          onShowComplaint(tag);
        }
      }}
      change={
        <span className="text-muted-foreground">
          {tag === null
            ? "nenhuma reclamação no período"
            : `${count.format(times)} ${times === 1 ? "vez" : "vezes"} no período`}
        </span>
      }
    />
  );
}

export function ReviewSummary({
  summary,
  onShowLow,
  onShowAll,
  onShowComplaint,
  active,
}: {
  summary: ModerationSummary;
  active: SummaryCardKey | null;
  onShowLow: () => void;
  onShowAll: () => void;
  onShowComplaint: (tag: ReviewTag) => void;
}) {
  return (
    <section aria-label="Resumo das avaliações" className="grid gap-4 sm:grid-cols-3">
      <SummaryCard
        active={active === "all"}
        label="Nota média"
        figure={summary.average === null ? "—" : formatRating(summary.average)}
        onClick={onShowAll}
        change={
          <ChangeLine
            current={summary.average}
            previous={summary.previousAverage}
            kind="rating"
            previousText={
              summary.previousAverage === null ? "—" : formatRating(summary.previousAverage)
            }
          />
        }
      />
      <SummaryCard
        active={active === "low"}
        label="Notas baixas (1 a 3)"
        figure={count.format(summary.low)}
        onClick={onShowLow}
        change={
          <ChangeLine
            current={summary.low}
            previous={summary.previousLow}
            kind="count"
            lowerIsBetter
            previousText={count.format(summary.previousLow)}
          />
        }
      />
      <ComplaintCard
        summary={summary}
        active={active === "complaint"}
        onShowComplaint={onShowComplaint}
      />
    </section>
  );
}
