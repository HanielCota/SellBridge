/*
 * The one place that knows Brazil's clock. Every "which day is it in Brazil" question, on the
 * server or in the browser, goes through here so the screens, the reports and the jobs agree.
 */

export const BRAZIL_TIME_ZONE = "America/Sao_Paulo";

/** Brazil (America/Sao_Paulo) has had no DST since 2019: a fixed UTC−3 offset. */
export const BRAZIL_OFFSET_MILLISECONDS = 3 * 60 * 60 * 1000;

/**
 * The calendar day (`YYYY-MM-DD`) an instant falls on in Brazil.
 *
 * @throws {RangeError} When the date is invalid.
 */
export function brazilDay(date: Date): string {
  const time = date.getTime();
  if (Number.isNaN(time)) {
    throw new RangeError("Cannot read the Brazil day of an invalid date");
  }
  return new Date(time - BRAZIL_OFFSET_MILLISECONDS).toISOString().slice(0, 10);
}

/** Midnight in Brazil that starts a calendar day (`YYYY-MM-DD`); an invalid day gives an invalid date. */
export function brazilMidnight(day: string): Date {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + BRAZIL_OFFSET_MILLISECONDS);
}

/** A calendar day as Brazilians write it: "2026-10-01" → "01/10/2026". */
export function brazilianDate(isoDay: string): string {
  return isoDay.split("-").toReversed().join("/");
}
