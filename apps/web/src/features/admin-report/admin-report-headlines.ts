import { SUPPORT_TARGETS } from "@sellbridge/shared/support-performance";
import type { ReportIndicatorRow, ReportMetricRow } from "@/features/report-kit/report-model";

/** The indicator each card comes from, and the name the "Desempenho" screen gives it. */
const HEADLINES = [
  { from: "Respondidos dentro do prazo", label: "1ª resposta no prazo" },
  { from: "Atrasados agora", label: "Fora do prazo agora" },
  { from: "Resolvidos sem reabrir", label: "Resolvidos sem reabrir" },
  { from: "Nota média", label: "Nota dos clientes" },
] as const;

/** "Desempenho" caps the tickets late right now; the indicator only counts them. */
const OVERDUE_LIMIT = { value: SUPPORT_TARGETS.overdue_now, kind: "max" } as const;

/** A rate indicator reads its rate as the card's figure; a count keeps its count. */
function asHeadline(row: ReportMetricRow, label: string): ReportMetricRow {
  const target = label === "Fora do prazo agora" ? OVERDUE_LIMIT : row.target;
  if (row.rate === null) {
    return { ...row, label, target, indent: false };
  }
  return {
    ...row,
    label,
    count: row.rate,
    countFormat: row.rateFormat,
    rate: null,
    target,
    indent: false,
  };
}

/**
 * The report's four leading cards: the "Desempenho" screen's four targets, under its names, so the
 * two screens open on the same figures.
 */
export function adminHeadlines(indicators: readonly ReportIndicatorRow[]): ReportMetricRow[] {
  const byLabel = new Map<string, ReportMetricRow>();
  for (const row of indicators) {
    if (row.kind === "metric") {
      byLabel.set(row.label, row);
    }
  }
  const headlines: ReportMetricRow[] = [];
  for (const { from, label } of HEADLINES) {
    const row = byLabel.get(from);
    if (row === undefined) {
      throw new Error(`Admin report indicator "${from}" is missing for its headline card`);
    }
    headlines.push(asHeadline(row, label));
  }
  return headlines;
}
