import type { AuditEntry } from "@sellbridge/database/repositories";
import { startOfBrazilDay } from "@sellbridge/shared/period-range";
import type { AuditPeriod } from "@sellbridge/shared/schemas";
import { brazilDayKey, nearDayName } from "@/lib/relative-time";

const DAY_MILLISECONDS = 86_400_000;
const PERIOD_DAYS: Record<AuditPeriod, number> = { hoje: 1, "7-dias": 7, "30-dias": 30 };

/** The first moment the period covers, counting today as its last day; no period means all. */
export function auditPeriodStart(period: AuditPeriod | undefined, now: Date): Date | undefined {
  if (period === undefined) {
    return undefined;
  }
  const daysBack = PERIOD_DAYS[period] - 1;
  return startOfBrazilDay(new Date(now.getTime() - daysBack * DAY_MILLISECONDS));
}

/** A visit to a customer's account: the entry, what was done inside and the exit, as one row. */
export interface AuditVisit {
  kind: "visit";
  id: string;
  start: AuditEntry;
  end: AuditEntry | null;
  /** What was done inside, oldest first. */
  actions: AuditEntry[];
}

export type AuditRow = { kind: "entry"; id: string; entry: AuditEntry } | AuditVisit;

interface OpenVisit {
  end: AuditEntry | null;
  actions: AuditEntry[];
  slot: number;
}

/** Dates may arrive as strings after the trip from the server. */
function timeOf(entry: AuditEntry): number {
  return new Date(entry.createdAt).getTime();
}

function visitKey(entry: AuditEntry): string {
  return `${entry.actorId ?? ""}:${entry.subjectId ?? ""}`;
}

function entryRow(entry: AuditEntry): AuditRow {
  return { kind: "entry", id: entry.id, entry };
}

/** The exit and the actions of a visit whose entry is on another page stay as plain rows. */
function unfinishedRows(open: OpenVisit): AuditRow[] {
  const pieces = open.end === null ? open.actions : [open.end, ...open.actions];
  return pieces.toSorted((left, right) => timeOf(right) - timeOf(left)).map(entryRow);
}

/**
 * Joins "entrou como o cliente", each "como o cliente: …" and "saiu da conta" of the same person
 * in the same account into one visit. Entries come newest first, so the exit is met before the
 * entry; the page order of everything else is kept.
 */
export function mergeVisits(entries: readonly AuditEntry[]): AuditRow[] {
  const slots: (AuditRow | OpenVisit)[] = [];
  const open = new Map<string, OpenVisit>();
  for (const entry of entries) {
    const key = visitKey(entry);
    const current = open.get(key);
    if (entry.action === "impersonation_ended" || entry.action === "acted_as_customer") {
      const visit = current ?? { end: null, actions: [], slot: slots.length };
      if (current === undefined) {
        open.set(key, visit);
        slots.push(visit);
      }
      if (entry.action === "impersonation_ended" && visit.end === null) {
        visit.end = entry;
        continue;
      }
      visit.actions.unshift(entry);
      continue;
    }
    if (entry.action === "impersonated") {
      const visit = current ?? { end: null, actions: [], slot: slots.length };
      open.delete(key);
      const row: AuditVisit = {
        kind: "visit",
        id: entry.id,
        start: entry,
        end: visit.end,
        actions: visit.actions,
      };
      if (current === undefined) {
        slots.push(row);
        continue;
      }
      slots[visit.slot] = row;
      continue;
    }
    slots.push(entryRow(entry));
  }
  return slots.flatMap((slot) => ("kind" in slot ? [slot] : unfinishedRows(slot)));
}

/** When the row happened: a visit is placed at its entry. */
export function auditRowDate(row: AuditRow): Date {
  return new Date(timeOf(row.kind === "visit" ? row.start : row.entry));
}

export interface AuditDay {
  key: string;
  label: string;
  rows: AuditRow[];
}

/** "Hoje · 30/11", "Ontem · 29/11", "28/11", or "28/11/2025" in another year; Brazil time. */
function dayLabel(key: string, now: Date): string {
  const [year = "", month = "", day = ""] = key.split("-");
  const sameYear = year === brazilDayKey(now).slice(0, 4);
  const date = sameYear ? `${day}/${month}` : `${day}/${month}/${year}`;
  const near = nearDayName(key, now);
  return near === null ? date : `${near} · ${date}`;
}

/**
 * Rows split by calendar day, in the order they came. A visit sits where its exit was met but is
 * dated by its entry, so one across midnight joins its own day instead of splitting the next.
 */
export function groupAuditByDay(rows: readonly AuditRow[], now: Date): AuditDay[] {
  const days = new Map<string, AuditDay>();
  for (const row of rows) {
    const key = brazilDayKey(auditRowDate(row));
    const day = days.get(key);
    if (day !== undefined) {
      day.rows.push(row);
      continue;
    }
    days.set(key, { key, label: dayLabel(key, now), rows: [row] });
  }
  return [...days.values()];
}

const MINUTES_PER_HOUR = 60;
const MINUTE_MILLISECONDS = 60_000;

/** "12 min", "1 h 05 min" or "menos de 1 min"; null while the exit is unknown. */
export function visitDurationLabel(visit: AuditVisit): string | null {
  if (visit.end === null) {
    return null;
  }
  const elapsed = timeOf(visit.end) - timeOf(visit.start);
  const minutes = Math.floor(elapsed / MINUTE_MILLISECONDS);
  if (!Number.isFinite(minutes) || minutes < 1) {
    return "menos de 1 min";
  }
  if (minutes < MINUTES_PER_HOUR) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  const rest = String(minutes % MINUTES_PER_HOUR).padStart(2, "0");
  return `${hours} h ${rest} min`;
}
