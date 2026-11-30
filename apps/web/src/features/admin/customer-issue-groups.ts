import type { CustomerIssue } from "@sellbridge/shared/customer-health";
import type { CustomerIssueEntry } from "./customer-ranking";
import { describeIssue } from "./issue-copy";

/*
 * The pending-issues inbox as one row per customer: every problem of that customer together,
 * the most urgent leading, who took them and how long the customer has waited.
 */

export interface CustomerIssueGroup {
  customer: CustomerIssueEntry["customer"];
  score: number | null;
  /** Most urgent first, as the server ordered them. */
  entries: CustomerIssueEntry[];
}

/** Keeps the server's order: a customer sits where their most urgent issue first appears. */
export function groupIssuesByCustomer(
  entries: readonly CustomerIssueEntry[],
): CustomerIssueGroup[] {
  const groups = new Map<string, CustomerIssueGroup>();
  for (const entry of entries) {
    const group = groups.get(entry.customer.id);
    if (group === undefined) {
      groups.set(entry.customer.id, {
        customer: entry.customer,
        score: entry.score,
        entries: [entry],
      });
      continue;
    }
    group.entries.push(entry);
  }
  return [...groups.values()];
}

const pluralTickets = (count: number) =>
  `${count} ${count === 1 ? "chamado esperando" : "chamados esperando"}`;

/** The few words of each issue's pill under the customer's name. */
export function issuePillLabel(issue: CustomerIssue): string {
  if (issue.kind === "ticket") {
    return pluralTickets(issue.count);
  }
  return describeIssue(issue).badge;
}

/** "Com você", "Com Ana Ribeiro", "Com Ana Ribeiro e você", or "Ninguém assumiu". */
export function ownerLabel(group: CustomerIssueGroup, adminId: string): string {
  const names = new Set<string>();
  for (const { triage } of group.entries) {
    if (triage === null || triage.assigneeId === null) {
      continue;
    }
    names.add(triage.assigneeId === adminId ? "você" : (triage.assigneeName ?? "outra pessoa"));
  }
  if (names.size === 0) {
    return "Ninguém assumiu";
  }
  // "você" goes last: "Com Ana Ribeiro e você" reads better than "Com você e Ana Ribeiro".
  const others = [...names].filter((name) => name !== "você");
  const list = names.has("você") ? [...others, "você"] : others;
  const last = list.at(-1) ?? "";
  const text = list.length === 1 ? last : `${list.slice(0, -1).join(", ")} e ${last}`;
  return `Com ${text}`;
}

export interface WaitInfo {
  since: Date;
  /** Past the answer deadline of the first ticket in line. */
  late: boolean;
}

/** How long the customer has waited for an answer, from their oldest waiting ticket. */
export function waitInfo(group: CustomerIssueGroup, now: Date): WaitInfo | null {
  for (const { issue } of group.entries) {
    if (issue.kind === "ticket" && issue.waitingSince !== null) {
      const late = issue.dueAt !== null && issue.dueAt.getTime() < now.getTime();
      return { since: issue.waitingSince, late };
    }
  }
  return null;
}

const MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

/** "há 25 min", "há 3 h", "há 2 dias": how long, never a calendar word like "anteontem". */
export function waitedFor(since: Date, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - since.getTime()) / MINUTE));
  if (minutes < MINUTES_PER_HOUR) {
    return `há ${minutes} min`;
  }
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) {
    return `há ${hours} h`;
  }
  const days = Math.floor(hours / HOURS_PER_DAY);
  return `há ${days} ${days === 1 ? "dia" : "dias"}`;
}
