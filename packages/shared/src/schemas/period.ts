import { z } from "zod";
import { withFallback, optionalParameter } from "./fallback.ts";

/** The periods the reports offer by default. */
export const PERIOD_PRESETS = ["today", "7d", "30d", "90d", "180d", "custom"] as const;
/** A year back: only screens that ask for it offer it (the supplier home). */
export const YEAR_PERIOD_PRESET = "365d";
/**
 * The calendar month so far, compared with the previous month up to the same moment, as the
 * monthly sales report counts it: only screens that ask for it offer it (the financial tabs).
 */
export const MONTH_PERIOD_PRESET = "month";
export const periodPresetSchema = z.enum([
  ...PERIOD_PRESETS,
  YEAR_PERIOD_PRESET,
  MONTH_PERIOD_PRESET,
]);
export type PeriodPreset = z.infer<typeof periodPresetSchema>;

export const PERIOD_LABELS: Record<PeriodPreset, string> = {
  today: "Hoje",
  "7d": "Últimos 7 dias",
  "30d": "Últimos 30 dias",
  "90d": "Últimos 90 dias",
  "180d": "Últimos 6 meses",
  "365d": "Últimos 12 meses",
  month: "Este mês",
  custom: "Personalizado",
};

export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD");

export const periodSearchSchema = z.object({
  period: withFallback(periodPresetSchema.default("30d"), "30d"),
  from: optionalParameter(isoDateSchema),
  to: optionalParameter(isoDateSchema),
  store: optionalParameter(z.uuid()),
});
export type PeriodSearch = z.infer<typeof periodSearchSchema>;
