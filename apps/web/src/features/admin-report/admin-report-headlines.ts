import type { ReportIndicatorRow, ReportMetricRow } from "@/features/report-kit/report-model";

/** The indicator each card comes from, and the name the team tab of "Desempenho" gives it. */
const HEADLINES = [
  { from: "Encerrados", label: "Resolvidos" },
  { from: "Primeira resposta (mediana)", label: "1ª resposta (normal)" },
  { from: "Respondidos dentro do prazo", label: "Respondidos no prazo" },
  { from: "Resolvidos sem reabrir", label: "Resolvidos que não voltaram" },
  { from: "Nota média", label: "Nota dos clientes" },
] as const;

/** A rate indicator reads its rate as the card's figure; a count keeps its count. */
function asHeadline(row: ReportMetricRow, label: string): ReportMetricRow {
  if (row.rate === null) {
    return { ...row, label, indent: false };
  }
  return {
    ...row,
    label,
    count: row.rate,
    countFormat: row.rateFormat,
    rate: null,
    indent: false,
  };
}

/**
 * The report's five leading cards: the same five figures, under the same names, as the team tab
 * of "Desempenho", so the two screens open on the same numbers.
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
