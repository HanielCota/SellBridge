const DAY_IN_MILLISECONDS = 86_400_000;
const DAYS_IN_WEEK = 7;

function dayOf(isoDate: string): Date {
  const date = new Date(`${isoDate}T12:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid calendar date: ${isoDate}`);
  }
  return date;
}

/** Monday 0 to Sunday 6, the way a Brazilian calendar starts its week. */
function mondayFirstWeekday(date: Date): number {
  return (date.getUTCDay() + DAYS_IN_WEEK - 1) % DAYS_IN_WEEK;
}

/**
 * The days from `fromDate` to `toDate` (`YYYY-MM-DD`) laid out in Monday-first weeks; `null`
 * fills the blanks before the first day and after the last.
 */
export function calendarWeeks(fromDate: string, toDate: string): (string | null)[][] {
  const first = dayOf(fromDate);
  const last = dayOf(toDate);
  const cells: (string | null)[] = Array.from({ length: mondayFirstWeekday(first) }, () => null);
  for (let time = first.getTime(); time <= last.getTime(); time += DAY_IN_MILLISECONDS) {
    cells.push(new Date(time).toISOString().slice(0, 10));
  }
  while (cells.length % DAYS_IN_WEEK !== 0) {
    cells.push(null);
  }
  return Array.from({ length: cells.length / DAYS_IN_WEEK }, (_, week) =>
    cells.slice(week * DAYS_IN_WEEK, (week + 1) * DAYS_IN_WEEK),
  );
}
