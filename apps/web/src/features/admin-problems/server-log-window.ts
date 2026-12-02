import { SERVER_LOG_PERIOD_HOURS, type ServerLogSearchParams } from "@sellbridge/shared/schemas";

const HOUR_MILLISECONDS = 60 * 60 * 1000;
/** "Ver registros desse momento" opens this much before and after the problem. */
const MOMENT_MARGIN_MILLISECONDS = 5 * 60 * 1000;

/** The time window the list reads: the exact one from a link, or the chosen period up to now. */
export function serverLogWindow(
  search: Pick<ServerLogSearchParams, "period" | "from" | "until">,
  now: Date,
): { since: Date; until?: Date } {
  if (search.from !== undefined) {
    const since = new Date(search.from);
    return search.until === undefined ? { since } : { since, until: new Date(search.until) };
  }
  return {
    since: new Date(now.getTime() - SERVER_LOG_PERIOD_HOURS[search.period] * HOUR_MILLISECONDS),
  };
}

/** The window around a moment (a problem's last occurrence), for the link on its page. */
export function serverLogMomentWindow(moment: Date): { from: string; until: string } {
  return {
    from: new Date(moment.getTime() - MOMENT_MARGIN_MILLISECONDS).toISOString(),
    until: new Date(moment.getTime() + MOMENT_MARGIN_MILLISECONDS).toISOString(),
  };
}
