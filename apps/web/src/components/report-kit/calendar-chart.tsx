import { Hint } from "@/components/ui/hint";
import { calendarWeeks } from "@/features/report-kit/calendar-weeks";
import { formatReportValue } from "@/features/report-kit/report-format";
import type { ReportCalendarDay } from "@/features/report-kit/report-model";

const WEEKDAY_HEADINGS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"] as const;

const dayName = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long",
  day: "2-digit",
  month: "2-digit",
  timeZone: "UTC",
});

function dateOf(isoDate: string): Date {
  return new Date(`${isoDate}T12:00:00.000Z`);
}

function dayHint(isoDate: string, day: ReportCalendarDay | undefined): string {
  const name = dayName.format(dateOf(isoDate));
  if (day === undefined || day.sales === 0) {
    return `${name}: nenhuma venda`;
  }
  const sales = day.sales === 1 ? "1 venda" : `${day.sales} vendas`;
  return `${name}: ${sales}, ${formatReportValue(day.revenueCents, "cents")}`;
}

function CalendarDay({
  isoDate,
  day,
  top,
}: {
  isoDate: string;
  day: ReportCalendarDay | undefined;
  top: number;
}) {
  const sales = day?.sales ?? 0;
  const strength = Math.round((sales / top) * 100);
  return (
    <Hint label={dayHint(isoDate, day)}>
      <div
        className="flex h-16 flex-col justify-between rounded-lg p-2 text-left"
        style={{
          backgroundColor: `color-mix(in oklab, var(--chart-brand) ${strength}%, var(--muted))`,
          // Dark ink only on the strongest days; mid tones keep the page's text color (4.5:1).
          color: strength > 75 ? "var(--brand-ink)" : "var(--foreground)",
        }}
      >
        {/* The date is small and faint in the corner; the sales are large on the other side with
            their word, so the two numbers never read alike. */}
        <span className="text-[11px] leading-none font-normal opacity-60">
          {dateOf(isoDate).getUTCDate()}
        </span>
        {sales === 0 ? null : (
          <span className="self-end text-right leading-none tabular-nums">
            <span className="text-lg font-bold">{sales}</span>
            <span className="ml-1 text-[11px] font-medium max-xl:hidden">
              {sales === 1 ? "venda" : "vendas"}
            </span>
          </span>
        )}
      </div>
    </Hint>
  );
}

/** Sales per day of the period, laid out as a Monday-first calendar; hover shows the revenue. */
export function CalendarChart({
  fromDate,
  toDate,
  days,
}: {
  fromDate: string;
  toDate: string;
  days: readonly ReportCalendarDay[];
}) {
  const byDate = new Map(days.map((day) => [day.date, day]));
  const top = Math.max(1, ...days.map((day) => day.sales));
  const total = days.reduce((sum, day) => sum + day.sales, 0);
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the calendar is a grid of colored days, which an <img> cannot hold; the label carries the total
    <figure role="img" aria-label={`${total} vendas no período, dia a dia`}>
      <div className="grid grid-cols-7 gap-1 text-xs tabular-nums">
        {WEEKDAY_HEADINGS.map((weekday) => (
          <span key={weekday} className="pb-1 text-center text-muted-foreground">
            {weekday}
          </span>
        ))}
        {calendarWeeks(fromDate, toDate)
          .flat()
          .map((isoDate, index) =>
            isoDate === null ? (
              <span key={`blank-${index}`} aria-hidden="true" />
            ) : (
              <CalendarDay key={isoDate} isoDate={isoDate} day={byDate.get(isoDate)} top={top} />
            ),
          )}
      </div>
    </figure>
  );
}
