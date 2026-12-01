import type { CustomerIssue } from "@sellbridge/shared/customer-health";
import { describe, expect, it } from "vitest";
import {
  groupIssuesByCustomer,
  issuePillLabel,
  ownerLabel,
  waitedFor,
  waitInfo,
} from "./customer-issue-groups";
import type { CustomerIssueEntry, EntryTriage } from "./customer-ranking";

const NOW = new Date("2026-11-30T12:00:00Z");
const HOUR = 3_600_000;

function ticket(count: number, waitedHours: number, dueInHours: number): CustomerIssue {
  return {
    kind: "ticket",
    count,
    waitingSince: new Date(NOW.getTime() - waitedHours * HOUR),
    dueAt: new Date(NOW.getTime() + dueInHours * HOUR),
  };
}

const STORE: CustomerIssue = {
  kind: "store",
  stores: [{ marketplace: "shopee", shopName: "Carla Pet", status: "expired", supplierName: null }],
};

function entry(
  customerId: string,
  issue: CustomerIssue,
  triage: EntryTriage | null = null,
): CustomerIssueEntry {
  return {
    customer: { id: customerId, name: customerId, email: `${customerId}@x.local`, banned: false },
    score: 50,
    issue,
    severity: issue.kind === "store" ? "danger" : "info",
    triage,
  };
}

const ana: EntryTriage = { assigneeId: "ana", assigneeName: "Ana Ribeiro", snoozedUntil: null };
const me: EntryTriage = { assigneeId: "me", assigneeName: "Eu", snoozedUntil: null };

describe("groupIssuesByCustomer", () => {
  it("puts every issue of a customer in one row, where the first one appeared", () => {
    const groups = groupIssuesByCustomer([
      entry("carla", STORE),
      entry("daniel", ticket(3, 1, 1)),
      entry("carla", ticket(2, 3, -1)),
    ]);

    expect(groups.map((group) => group.customer.id)).toEqual(["carla", "daniel"]);
    expect(groups[0]?.entries.map((item) => item.issue.kind)).toEqual(["store", "ticket"]);
  });
});

describe("issuePillLabel", () => {
  it("says how many tickets wait", () => {
    expect(issuePillLabel(ticket(1, 1, 1))).toBe("1 chamado esperando");
    expect(issuePillLabel(ticket(3, 1, 1))).toBe("3 chamados esperando");
  });

  it("names a disconnected store", () => {
    expect(issuePillLabel(STORE)).toBe("Loja desconectada");
  });
});

describe("ownerLabel", () => {
  it("says nobody took it", () => {
    const [group] = groupIssuesByCustomer([entry("carla", STORE)]);

    expect(group === undefined ? "" : ownerLabel(group, "me")).toBe("Ninguém assumiu");
  });

  it("names everyone who took one of the customer's issues, you last", () => {
    const [group] = groupIssuesByCustomer([
      entry("carla", STORE, me),
      entry("carla", ticket(1, 1, 1), ana),
    ]);

    expect(group === undefined ? "" : ownerLabel(group, "me")).toBe("Com Ana Ribeiro e você");
  });
});

describe("waitInfo", () => {
  it("is late once the first answer is past its deadline", () => {
    const [group] = groupIssuesByCustomer([
      entry("carla", STORE),
      entry("carla", ticket(2, 3, -1)),
    ]);

    expect(group === undefined ? null : waitInfo(group, NOW)).toEqual({
      since: new Date(NOW.getTime() - 3 * HOUR),
      late: true,
    });
  });

  it("has nothing to say without waiting tickets", () => {
    const [group] = groupIssuesByCustomer([entry("carla", STORE)]);

    expect(group === undefined ? undefined : waitInfo(group, NOW)).toBeNull();
  });
});

describe("waitedFor", () => {
  it("says how long in minutes, hours or days", () => {
    expect(waitedFor(new Date(NOW.getTime() - 25 * 60_000), NOW)).toBe("há 25 min");
    expect(waitedFor(new Date(NOW.getTime() - 20 * HOUR), NOW)).toBe("há 20 h");
    expect(waitedFor(new Date(NOW.getTime() - 49 * HOUR), NOW)).toBe("há 2 dias");
  });
});
