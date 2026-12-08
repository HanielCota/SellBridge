import type { CustomerSummary } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import {
  buildJourney,
  countIssues,
  countNeedingHelp,
  countQueues,
  filterQueue,
  indexTriage,
  listIssueEntries,
  pageOfCustomers,
  rankCustomers,
} from "./customer-ranking";

const NOW = new Date("2026-10-11T12:00:00Z");
const DAY = 86_400_000;

function customer(id: string, overrides: Partial<CustomerSummary> = {}): CustomerSummary {
  return {
    id,
    name: `Cliente ${id}`,
    email: `${id}@sellbridge.test`,
    emailVerified: true,
    role: "user",
    banned: false,
    banReason: null,
    createdAt: new Date(NOW.getTime() - 60 * DAY),
    tenantId: `tenant-${id}`,
    connectedStores: 1,
    publishedListings: 5,
    failedListings: 0,
    recentOrders: 10,
    recentRevenueCents: 100_000,
    previousOrders: 10,
    hasHolder: true,
    hasSupplier: true,
    stores: [{ marketplace: "shopee", shopName: "Loja", status: "connected", supplierName: null }],
    waitingTickets: 0,
    oldestWaitingSince: null,
    nextResponseDueAt: null,
    lastSeenAt: NOW,
    courtesyExpiresAt: null,
    ...overrides,
  };
}

const ranked = rankCustomers(
  [
    customer("healthy", { recentRevenueCents: 500_000 }),
    customer("broken", {
      stores: [{ marketplace: "shopee", shopName: "Loja", status: "expired", supplierName: null }],
      failedListings: 2,
    }),
    customer("ticket", { waitingTickets: 1, recentRevenueCents: 0 }),
    customer("new", { publishedListings: 0, createdAt: new Date(NOW.getTime() - 10 * DAY) }),
    customer("blocked", { banned: true }),
  ],
  NOW,
);

describe("customer ranking", () => {
  it("counts customers per issue kind", () => {
    expect(countIssues(ranked)).toEqual({
      store: 1,
      listings: 1,
      ticket: 1,
      onboarding: 1,
      cooling: 0,
      courtesy: 0,
    });
  });

  it("puts real problems first, then the weakest, and blocked accounts last", () => {
    const page = pageOfCustomers(ranked, { sort: "health", page: 1, pageSize: 10 });
    expect(page.items.map((item) => item.id)).toEqual([
      "broken",
      "ticket",
      "new",
      "healthy",
      "blocked",
    ]);
  });

  it("filters by issue and paginates the result", () => {
    const page = pageOfCustomers(ranked, {
      issue: "ticket",
      sort: "revenue",
      page: 1,
      pageSize: 5,
    });
    expect(page.total).toBe(1);
    expect(page.items[0]?.id).toBe("ticket");

    const second = pageOfCustomers(ranked, { sort: "revenue", page: 2, pageSize: 2 });
    expect(second.totalPages).toBe(3);
    expect(second.items).toHaveLength(2);
  });

  it("lists the problems that stop a sale, most urgent kind first, with no kind picked", () => {
    const entries = listIssueEntries(ranked, { triage: indexTriage([]) });
    expect(entries.map((entry) => entry.issue.kind)).toEqual(["store", "listings", "ticket"]);
    const onboarding = listIssueEntries(ranked, { kind: "onboarding", triage: indexTriage([]) });
    expect(onboarding.map((entry) => entry.customer.id)).toEqual(["new"]);
  });

  it("splits the queue into open, taken and snoozed issues", () => {
    const triage = indexTriage([
      {
        userId: "broken",
        issueKind: "store",
        assigneeId: "admin",
        assigneeName: "Admin",
        snoozedUntil: null,
      },
      {
        userId: "ticket",
        issueKind: "ticket",
        assigneeId: null,
        assigneeName: null,
        snoozedUntil: new Date(NOW.getTime() + DAY),
      },
      {
        userId: "broken",
        issueKind: "listings",
        assigneeId: "admin",
        assigneeName: "Admin",
        snoozedUntil: new Date(NOW.getTime() - DAY),
      },
    ]);
    const entries = listIssueEntries(ranked, { triage });
    // Customers, not issues: a customer with several open issues counts once.
    expect(countQueues(entries, "admin", NOW)).toEqual({ open: 1, mine: 1, snoozed: 1 });
    expect(filterQueue(entries, "mine", "admin", NOW).map((entry) => entry.issue.kind)).toEqual([
      "store",
      "listings",
    ]);
    expect(filterQueue(entries, "snoozed", "admin", NOW)[0]?.customer.id).toBe("ticket");
  });

  it("counts a customer with two open issues once, as the inbox shows one row each", () => {
    const entries = listIssueEntries(ranked, { triage: indexTriage([]) });
    const [first] = entries;
    const twice =
      first === undefined
        ? entries
        : [...entries, { ...first, issue: { kind: "listings" as const, count: 1 } }];

    expect(countQueues(twice, "admin", NOW).open).toBe(countQueues(entries, "admin", NOW).open);
  });

  it("groups customers by stage and leaves blocked ones out", () => {
    const journey = buildJourney(ranked);
    const ids = Object.fromEntries(
      journey.map((column) => [column.stage, column.customers.map((item) => item.id)]),
    );
    expect(ids).toEqual({
      setup: ["new"],
      selling: ["ticket", "healthy"],
      at_risk: ["broken"],
      cooling: [],
    });
  });
});

describe("who needs help", () => {
  const stalledSignup = customer("stalled-signup", {
    hasHolder: false,
    hasSupplier: false,
    stores: [],
    publishedListings: 0,
    recentOrders: 0,
    previousOrders: 0,
    recentRevenueCents: 0,
    createdAt: new Date(NOW.getTime() - 40 * DAY),
    lastSeenAt: new Date(NOW.getTime() - 40 * DAY),
  });
  const inactiveOnly = customer("inactive-only", {
    lastSeenAt: new Date(NOW.getTime() - 45 * DAY),
  });
  const salesDropOnly = customer("sales-drop-only", { recentOrders: 2, previousOrders: 10 });
  const courtesyOnly = customer("courtesy-only", {
    courtesyExpiresAt: new Date(NOW.getTime() + DAY),
  });
  const disconnected = customer("disconnected", {
    stores: [{ marketplace: "shopee", shopName: "Loja", status: "expired", supplierName: null }],
  });
  const stalledWithTicket = customer("stalled-with-ticket", {
    publishedListings: 0,
    createdAt: new Date(NOW.getTime() - 10 * DAY),
    waitingTickets: 1,
  });
  const base = rankCustomers(
    [stalledSignup, inactiveOnly, salesDropOnly, courtesyOnly, disconnected, stalledWithTicket],
    NOW,
  );

  it("counts only customers with a store, listing or ticket problem", () => {
    expect(countNeedingHelp(base)).toBe(2);
  });

  it("leaves a stalled sign-up out of the help count but in its own card", () => {
    const [signup] = rankCustomers([stalledSignup], NOW);

    expect(signup === undefined ? -1 : countNeedingHelp([signup])).toBe(0);
    expect(countIssues(base).onboarding).toBe(2);
  });

  it("leaves inactive, falling sales and courtesy ending out of the help count", () => {
    const quiet = rankCustomers([inactiveOnly, salesDropOnly, courtesyOnly], NOW);

    expect(quiet.every((item) => item.health.issues.length > 0)).toBe(true);
    expect(countNeedingHelp(quiet)).toBe(0);
  });

  it("keeps a customer with a real problem and unfinished steps in the help count", () => {
    const [both] = rankCustomers([stalledWithTicket], NOW);

    expect(both === undefined ? 0 : countNeedingHelp([both])).toBe(1);
  });

  it("shows real problems before a stalled sign-up with a lower score", () => {
    const page = pageOfCustomers(base, { sort: "health", page: 1, pageSize: 10 });

    expect(
      page.items
        .slice(0, 2)
        .map((item) => item.id)
        .toSorted(),
    ).toEqual(["disconnected", "stalled-with-ticket"]);
  });

  it("orders stalled sign-ups closest to finishing first, then the newest", () => {
    const newer = customer("newer-zero", {
      hasHolder: false,
      hasSupplier: false,
      stores: [],
      publishedListings: 0,
      createdAt: new Date(NOW.getTime() - 5 * DAY),
    });
    const signups = rankCustomers([stalledSignup, newer, stalledWithTicket], NOW);

    const page = pageOfCustomers(signups, {
      issue: "onboarding",
      sort: "setup",
      page: 1,
      pageSize: 10,
    });

    expect(page.items.map((item) => item.id)).toEqual([
      "stalled-with-ticket",
      "newer-zero",
      "stalled-signup",
    ]);
  });
});
