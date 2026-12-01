import type { ProfileKind } from "@sellbridge/shared/profile-kind";
import type { Rate, SubjectPerformance } from "@sellbridge/shared/support-performance";
import { formatPercent } from "@/lib/percent";
import { formatMinutes, formatRating } from "./performance-format";

/*
 * The subjects tab grouped by topic: each topic's totals and the facts of its situations, in
 * short sentences that leave out what was never measured instead of filling columns with dashes.
 */

export interface TopicSummary {
  key: string;
  origin: ProfileKind;
  category: SubjectPerformance["category"];
  opened: number;
  previous: number;
  noReopen: Rate;
  rating: Rate;
  /** Situations, the most opened first. */
  subjects: SubjectPerformance[];
}

/** Several rates as one, each weighted by how many items it was measured on. */
function pooled(rates: readonly Rate[]): Rate {
  const sample = rates.reduce((sum, rate) => sum + rate.sample, 0);
  if (sample === 0) {
    return { value: null, sample: 0 };
  }
  const total = rates.reduce((sum, rate) => sum + (rate.value ?? 0) * rate.sample, 0);
  return { value: total / sample, sample };
}

/** Topics with their totals, the most opened first; situations sorted the same way. */
export function topicSummaries(subjects: readonly SubjectPerformance[]): TopicSummary[] {
  const groups = new Map<string, SubjectPerformance[]>();
  for (const subject of subjects) {
    const key = `${subject.origin}|${subject.category}`;
    groups.set(key, [...(groups.get(key) ?? []), subject]);
  }
  return [...groups.entries()]
    .map(([key, items]) => {
      const leading = items[0];
      if (leading === undefined) {
        throw new Error(`Topic group ${key} has no subjects`);
      }
      return {
        key,
        origin: leading.origin,
        category: leading.category,
        opened: items.reduce((sum, subject) => sum + subject.opened.current, 0),
        previous: items.reduce((sum, subject) => sum + subject.opened.previous, 0),
        noReopen: pooled(items.map((subject) => subject.noReopen)),
        rating: pooled(items.map((subject) => subject.rating)),
        subjects: items.toSorted((first, second) => second.opened.current - first.opened.current),
      };
    })
    .toSorted((first, second) => second.opened - first.opened);
}

/** "18 h para resolver · 67% sem reabrir · nota 4,3", leaving out what was not measured. */
export function subjectFactsText(
  subject: Pick<SubjectPerformance, "resolveMinutes" | "noReopen" | "rating">,
): string | null {
  const parts = [
    subject.resolveMinutes === null
      ? null
      : `${formatMinutes(subject.resolveMinutes)} para resolver`,
    subject.noReopen.value === null ? null : `${formatPercent(subject.noReopen.value)} sem reabrir`,
    subject.rating.value === null ? null : `nota ${formatRating(subject.rating.value)}`,
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(" · ");
}
