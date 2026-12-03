import { describe, expect, it } from "vitest";
import {
  assertCanReceiveNotice,
  assertGroupNoticeAllowed,
  assertGroupSize,
  MAX_GROUP_NOTICE_RECIPIENTS,
  type NoticeRecipient,
  pickNoticeRecipients,
} from "./customer-notice";

const NOW = new Date("2026-12-01T12:00:00Z");

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * 86_400_000);
}

/** A reseller who filled in the holder, picked a supplier and stopped before connecting a store. */
function reseller(overrides: Partial<NoticeRecipient> = {}): NoticeRecipient {
  return {
    id: "reseller-1",
    name: "Loja da Ana",
    role: "user",
    tenantId: "tenant-1",
    banned: false,
    createdAt: daysAgo(20),
    hasHolder: true,
    hasSupplier: true,
    stores: [],
    publishedListings: 0,
    failedListings: 0,
    waitingTickets: 0,
    oldestWaitingSince: null,
    nextResponseDueAt: null,
    recentOrders: 0,
    previousOrders: 0,
    lastSeenAt: daysAgo(15),
    courtesyExpiresAt: null,
    ...overrides,
  };
}

describe("pickNoticeRecipients", () => {
  it("keeps only the resellers whose next first step is the chosen one", () => {
    const atStore = reseller({ id: "at-store" });
    const atHolder = reseller({ id: "at-holder", hasHolder: false });
    const done = reseller({
      id: "done",
      stores: [
        { marketplace: "shopee", shopName: "Loja", status: "connected", supplierName: null },
      ],
      publishedListings: 3,
    });

    const picked = pickNoticeRecipients([atStore, atHolder, done], "store", NOW);

    expect(picked.map((customer) => customer.id)).toEqual(["at-store"]);
  });

  it("leaves out blocked accounts, team accounts and accounts without a store account", () => {
    const customers = [
      reseller({ id: "ok" }),
      reseller({ id: "blocked", banned: true }),
      reseller({ id: "team", role: "agent" }),
      reseller({ id: "no-tenant", tenantId: null }),
    ];

    const picked = pickNoticeRecipients(customers, "store", NOW);

    expect(picked.map((customer) => customer.id)).toEqual(["ok"]);
  });
});

describe("assertCanReceiveNotice", () => {
  it("returns the reseller's store account", () => {
    expect(assertCanReceiveNotice(reseller())).toBe("tenant-1");
  });

  it("refuses a team account", () => {
    expect(() => assertCanReceiveNotice(reseller({ role: "admin" }))).toThrow(/equipe/);
  });

  it("refuses a blocked account, saying how to fix it", () => {
    expect(() => assertCanReceiveNotice(reseller({ banned: true }))).toThrow(/Desbloqueie/);
  });

  it("refuses an account without a store account", () => {
    expect(() => assertCanReceiveNotice(reseller({ tenantId: "" }))).toThrow(/loja/);
  });
});

describe("assertGroupSize", () => {
  it("refuses an empty group", () => {
    expect(() => assertGroupSize(0)).toThrow(/Nenhum revendedor/);
  });

  it("accepts a group at the limit and refuses one past it", () => {
    expect(() => assertGroupSize(MAX_GROUP_NOTICE_RECIPIENTS)).not.toThrow();
    expect(() => assertGroupSize(MAX_GROUP_NOTICE_RECIPIENTS + 1)).toThrow(/máximo/);
  });
});

describe("assertGroupNoticeAllowed", () => {
  it("allows the first group notice", () => {
    expect(() => assertGroupNoticeAllowed(null, NOW)).not.toThrow();
  });

  it("refuses a second one within a minute and allows it after", () => {
    const thirtySecondsAgo = new Date(NOW.getTime() - 30_000);
    const twoMinutesAgo = new Date(NOW.getTime() - 120_000);

    expect(() => assertGroupNoticeAllowed(thirtySecondsAgo, NOW)).toThrow(/1 minuto/);
    expect(() => assertGroupNoticeAllowed(twoMinutesAgo, NOW)).not.toThrow();
  });
});
