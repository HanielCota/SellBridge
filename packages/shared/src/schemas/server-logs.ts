import { z } from "zod";
import { PROBLEM_SERVICES } from "../domain/problem-areas.ts";
import { STORED_LOG_LEVELS } from "../domain/server-logs.ts";
import { freeText } from "./common.ts";
import { optionalParameter, withFallback } from "./fallback.ts";

/** How far back the admin "Registros" tab looks; entries are kept for 7 days. */
export const SERVER_LOG_PERIODS = ["1h", "24h", "7d"] as const;
export type ServerLogPeriod = (typeof SERVER_LOG_PERIODS)[number];

export const SERVER_LOG_PERIOD_HOURS: Readonly<Record<ServerLogPeriod, number>> = {
  "1h": 1,
  "24h": 24,
  "7d": 7 * 24,
};

const MAXIMUM_EVENT_SEARCH_LENGTH = 100;
const MAXIMUM_TEXT_SEARCH_LENGTH = 200;

function searchText(maximum: number) {
  return optionalParameter(
    freeText().trim().min(1).max(maximum, `Use até ${maximum} caracteres na busca.`),
  );
}

/**
 * `/admin/problemas/registros`: the filters live in the URL, so a link (the one on a problem's
 * page) opens the same list. `from` and `until` pick an exact window and win over `period`.
 */
export const serverLogSearchSchema = z.object({
  period: withFallback(z.enum(SERVER_LOG_PERIODS).default("24h"), "24h"),
  from: optionalParameter(z.iso.datetime()),
  until: optionalParameter(z.iso.datetime()),
  level: optionalParameter(z.enum(STORED_LOG_LEVELS)),
  service: optionalParameter(z.enum(PROBLEM_SERVICES)),
  event: searchText(MAXIMUM_EVENT_SEARCH_LENGTH),
  text: searchText(MAXIMUM_TEXT_SEARCH_LENGTH),
  trace: optionalParameter(z.string().regex(/^[0-9a-f]{16}$/)),
});
export type ServerLogSearchParams = z.infer<typeof serverLogSearchSchema>;

/** "<logged at ISO time>_<id>" of the previous page's last entry. */
const serverLogCursorSchema = z
  .string()
  .max(60)
  .regex(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z_\d{1,18}$/, "Página inválida");

export const serverLogPageRequestSchema = serverLogSearchSchema.extend({
  cursor: serverLogCursorSchema.optional(),
});
export type ServerLogPageRequest = z.infer<typeof serverLogPageRequestSchema>;
