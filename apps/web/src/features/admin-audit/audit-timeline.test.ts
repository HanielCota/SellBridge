import type { AuditEntry } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import {
  auditPeriodStart,
  groupAuditByDay,
  mergeVisits,
  visitDurationLabel,
  type AuditVisit,
} from "./audit-timeline";

function entry(id: string, action: string, at: string, actorId = "ana"): AuditEntry {
  return {
    id,
    source: "account",
    action,
    actorId,
    actorName: "Ana",
    subjectLabel: "Loja X",
    subjectId: "cliente-1",
    entityType: null,
    details: null,
    createdAt: new Date(at),
  };
}

describe("auditPeriodStart", () => {
  const now = new Date("2026-11-30T15:00:00Z");

  it("starts today at midnight in Brazil time", () => {
    expect(auditPeriodStart("hoje", now)?.toISOString()).toBe("2026-11-30T03:00:00.000Z");
  });

  it("counts today as the last of the 7 days", () => {
    expect(auditPeriodStart("7-dias", now)?.toISOString()).toBe("2026-11-24T03:00:00.000Z");
  });

  it("has no start without a period", () => {
    expect(auditPeriodStart(undefined, now)).toBeUndefined();
  });
});

describe("mergeVisits", () => {
  it("joins the entry, the actions and the exit of one visit, keeping other rows in place", () => {
    const rows = mergeVisits([
      entry("other", "ban_changed", "2026-11-30T15:00:00Z"),
      entry("exit", "impersonation_ended", "2026-11-30T14:20:00Z"),
      entry("act2", "acted_as_customer", "2026-11-30T14:15:00Z"),
      entry("act1", "acted_as_customer", "2026-11-30T14:10:00Z"),
      entry("enter", "impersonated", "2026-11-30T14:05:00Z"),
    ]);

    expect(rows.map((row) => row.id)).toEqual(["other", "enter"]);
    const visit = rows[1];
    expect(visit?.kind === "visit" ? visit.end?.id : null).toBe("exit");
    expect(visit?.kind === "visit" ? visit.actions.map((action) => action.id) : []).toEqual([
      "act1",
      "act2",
    ]);
  });

  it("does not mix visits of two people in the same account", () => {
    const rows = mergeVisits([
      entry("exit-bia", "impersonation_ended", "2026-11-30T14:20:00Z", "bia"),
      entry("enter-ana", "impersonated", "2026-11-30T14:10:00Z", "ana"),
      entry("enter-bia", "impersonated", "2026-11-30T14:05:00Z", "bia"),
    ]);

    expect(
      rows.map((row) => [row.id, row.kind === "visit" ? (row.end?.id ?? null) : null]),
    ).toEqual([
      ["enter-bia", "exit-bia"],
      ["enter-ana", null],
    ]);
  });

  it("keeps the exit and actions as plain rows when the entry is on another page", () => {
    const rows = mergeVisits([
      entry("exit", "impersonation_ended", "2026-11-30T14:20:00Z"),
      entry("act", "acted_as_customer", "2026-11-30T14:15:00Z"),
    ]);

    expect(rows.map((row) => [row.kind, row.id])).toEqual([
      ["entry", "exit"],
      ["entry", "act"],
    ]);
  });
});

describe("groupAuditByDay", () => {
  it("names today and yesterday and adds the year only to another year", () => {
    const now = new Date("2026-11-30T15:00:00Z");
    const rows = mergeVisits([
      entry("a", "ban_changed", "2026-11-30T12:00:00Z"),
      entry("b", "ban_changed", "2026-11-30T02:00:00Z"),
      entry("c", "ban_changed", "2026-11-28T12:00:00Z"),
      entry("d", "ban_changed", "2025-12-15T12:00:00Z"),
    ]);

    const days = groupAuditByDay(rows, now);

    expect(days.map((day) => [day.label, day.rows.length])).toEqual([
      ["Hoje · 30/11", 1],
      ["Ontem · 29/11", 1],
      ["28/11", 1],
      ["15/12/2025", 1],
    ]);
  });
});

function visitOf(start: string, end: string | null): AuditVisit {
  return {
    kind: "visit",
    id: "v",
    start: entry("s", "impersonated", start),
    end: end === null ? null : entry("e", "impersonation_ended", end),
    actions: [],
  };
}

describe("groupAuditByDay with a visit across midnight", () => {
  it("keeps one section per day", () => {
    const now = new Date("2026-11-30T15:00:00Z");
    const rows = mergeVisits([
      entry("a", "ban_changed", "2026-11-30T12:00:00Z", "bia"),
      entry("exit", "impersonation_ended", "2026-11-30T03:10:00Z"),
      entry("b", "ban_changed", "2026-11-30T03:05:00Z", "bia"),
      entry("start", "impersonated", "2026-11-30T02:50:00Z"),
    ]);

    const days = groupAuditByDay(rows, now);

    expect(days.map((day) => day.key)).toEqual(["2026-11-30", "2026-11-29"]);
    expect(days[0]?.rows.map((row) => row.id)).toEqual(["a", "b"]);
  });
});

describe("visitDurationLabel", () => {
  it("writes minutes, then hours and minutes", () => {
    expect(visitDurationLabel(visitOf("2026-11-30T14:00:00Z", "2026-11-30T14:12:30Z"))).toBe(
      "12 min",
    );
    expect(visitDurationLabel(visitOf("2026-11-30T14:00:00Z", "2026-11-30T15:05:00Z"))).toBe(
      "1 h 05 min",
    );
    expect(visitDurationLabel(visitOf("2026-11-30T14:00:00Z", "2026-11-30T14:00:20Z"))).toBe(
      "menos de 1 min",
    );
  });

  it("has no duration while the exit is unknown", () => {
    expect(visitDurationLabel(visitOf("2026-11-30T14:00:00Z", null))).toBeNull();
  });
});
