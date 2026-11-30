import { Hint } from "@/components/ui/hint";
import { calendarWeeks } from "@/features/report-kit/calendar-weeks";
import { formatCompactValue, formatReportValue } from "@/features/report-kit/report-format";
import type { ReportCalendarDay } from "@/features/report-kit/report-model";
import { cn } from "@/lib/utils";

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

/** Today in Brazil time, `YYYY-MM-DD`, to ring the current day. */
function todayInBrazil(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

function CalendarDay({
  isoDate,
  day,
  top,
  today,
}: {
  isoDate: string;
  day: ReportCalendarDay | undefined;
  top: number;
  today: boolean;
}) {
  const sales = day?.sales ?? 0;
  return (
    <Hint label={dayHint(isoDate, day)}>
      <div
        className={cn(
          "flex h-24 flex-col justify-between rounded-xl bg-muted/50 p-2.5 text-left",
          today && "ring-2 ring-brand ring-inset",
        )}
      >
        <span className="text-xs leading-none text-muted-foreground tabular-nums">
          {dateOf(isoDate).getUTCDate()}
        </span>
        {day === undefined || sales === 0 ? (
          <span className="text-xs text-muted-foreground/60">—</span>
        ) : (
          <span className="space-y-1.5">
            <span className="block text-[11px] leading-none text-muted-foreground tabular-nums">
              {formatCompactValue(day.revenueCents, "cents")}
            </span>
            <span className="flex items-center gap-2">
              <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full bg-chart-brand"
                  style={{ width: `${Math.round((sales / top) * 100)}%` }}
                />
              </span>
              <span className="text-lg leading-none font-bold tabular-nums">{sales}</span>
            </span>
          </span>
        )}
      </div>
    </Hint>
  );
}

/** Sales per day as a Monday-first calendar: each day's revenue and a bar of its sales. */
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
  const today = todayInBrazil();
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
              <CalendarDay
                key={isoDate}
                isoDate={isoDate}
                day={byDate.get(isoDate)}
                top={top}
                today={isoDate === today}
              />
            ),
          )}
      </div>
    </figure>
  );
}
