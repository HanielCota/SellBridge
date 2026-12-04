import { BRAZIL_TIME_ZONE } from "@sellbridge/shared/brazil-time";
import { SUPPORT_TARGETS, type QueueRow } from "@sellbridge/shared/support-performance";
import type { ReportPeriod } from "@sellbridge/shared/report-period";

const monthNames = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];
const timeFormatter = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: BRAZIL_TIME_ZONE,
});

interface DayParts {
  day: number;
  month: string;
  year: string;
}

function partsOf(iso: string): DayParts {
  const [year = "", month = "", day = ""] = iso.split("-");
  const monthName = monthNames[Number(month) - 1];
  if (monthName === undefined || Number.isNaN(Number(day))) {
    throw new Error(`Report date "${iso}" is not YYYY-MM-DD`);
  }
  return { day: Number(day), month: monthName, year };
}

/** "1 a 30 de novembro"; the year only shows when the period crosses one. */
export function shortRangeLabel(fromDate: string, toDate: string): string {
  const from = partsOf(fromDate);
  const to = partsOf(toDate);
  if (from.year !== to.year) {
    return `${from.day} de ${from.month} de ${from.year} a ${to.day} de ${to.month} de ${to.year}`;
  }
  if (from.month !== to.month) {
    return `${from.day} de ${from.month} a ${to.day} de ${to.month}`;
  }
  return `${from.day} a ${to.day} de ${to.month}`;
}

/** The one place the page says whether its numbers can still move. */
function statusLabel(period: ReportPeriod, generatedAt: string | null): string {
  if (period.status === "partial") {
    return generatedAt === null
      ? "parcial"
      : `parcial, números até hoje às ${timeFormatter.format(new Date(generatedAt))}`;
  }
  if (period.kind === "month") {
    return "mês fechado";
  }
  return `${period.days} ${period.days === 1 ? "dia" : "dias"}`;
}

/** "1 a 30 de novembro · parcial, números até hoje às 05:16", under the page title. */
export function reportHeadingLine(period: ReportPeriod, generatedAt: string | null): string {
  return `${shortRangeLabel(period.fromDate, period.toDate)} · ${statusLabel(period, generatedAt)}`;
}

export interface QueueNow {
  open: number;
  overdue: number;
  /** How many late tickets the team accepts at once, as on "Desempenho". */
  overdueLimit: number;
  unassigned: number;
}

/** The queue right now, apart from the month the report covers. */
export function queueNowOf(queue: readonly QueueRow[]): QueueNow {
  return {
    open: queue.length,
    overdue: queue.filter((row) => row.overdue).length,
    overdueLimit: SUPPORT_TARGETS.overdue_now,
    unassigned: queue.filter((row) => row.assigneeId === null).length,
  };
}
