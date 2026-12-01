import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { member, notificationDeliveries, tickets } from "../schema/index.ts";
import { createTestDatabase, createTestTenantPair, createTestUsers } from "../testing/fixtures.ts";
import { lastAdminActionAt, recordAdminEvent } from "./customer-care.ts";
import { queueSupportReplyNotices } from "./notification-producers.ts";
import { openTeamTicket } from "./support-create.ts";
import { getSupportPerformanceRows } from "./support-performance.ts";
import { supportReplyEvents } from "./notification-reply-events.ts";
import { listUnreadSupportReplies } from "./support.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let users: Awaited<ReturnType<typeof createTestUsers>>;
let reseller = "";
let teamMember = "";
let otherReseller = "";

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  users = await createTestUsers(database, 3);
  [reseller = "", teamMember = "", otherReseller = ""] = users.ids;
  await database.insert(member).values(
    [
      [tenants.tenantA, reseller],
      [tenants.tenantB, otherReseller],
    ].map(([organizationId = "", userId = ""]) => ({
      id: randomUUID(),
      organizationId,
      userId,
      role: "owner",
      createdAt: new Date(),
    })),
  );
});

afterAll(async () => {
  await tenants.cleanup();
  await users.cleanup();
  await database.$client.end();
});

async function openNotice(now = new Date()) {
  const { ticketId } = await openTeamTicket(database, {
    tenantId: tenants.tenantA,
    customerId: reseller,
    authorId: teamMember,
    subject: "A Shopee já está liberada",
    body: "Volte e conecte a sua loja da Shopee para começar a vender.",
    now,
  });
  return ticketId;
}

describe("openTeamTicket", () => {
  it("opens the ticket on the reseller's account as already answered, owing the team nothing", async () => {
    const ticketId = await openNotice();

    const [ticket] = await database.select().from(tickets).where(eq(tickets.id, ticketId));

    expect(ticket).toMatchObject({
      tenantId: tenants.tenantA,
      createdById: reseller,
      status: "answered",
      awaitingSince: null,
      responseDueAt: null,
    });
  });

  it("shows up unread in the reseller's bell and nowhere else", async () => {
    const ticketId = await openNotice();

    const mine = await listUnreadSupportReplies(database, tenants.tenantA, reseller, 50);
    const others = await listUnreadSupportReplies(database, tenants.tenantB, otherReseller, 50);

    expect(mine.map((row) => row.ticketId)).toContain(ticketId);
    expect(others.map((row) => row.ticketId)).not.toContain(ticketId);
  });

  it("tells the bell the team wrote first", async () => {
    const ticketId = await openNotice();

    const events = await supportReplyEvents(
      database,
      { tenantId: tenants.tenantA, userId: reseller },
      50,
    );

    expect(events.find((event) => event.entityId === ticketId)?.fromTeam).toBe(true);
  });

  it("queues the bell notice for the reseller and never an e-mail", async () => {
    const ticketId = await openNotice();

    await queueSupportReplyNotices(database, { ticketId, at: new Date() });
    const notices = await database
      .select()
      .from(notificationDeliveries)
      .where(
        and(
          eq(notificationDeliveries.recipientId, reseller),
          eq(notificationDeliveries.event, "support_reply"),
        ),
      );
    const ours = notices.filter((row) => row.dedupeKey.startsWith(`ticket:${ticketId}:`));

    expect(ours.map((row) => row.channel)).toEqual(["push"]);
  });

  it("stays out of the opened-ticket metrics", async () => {
    const now = new Date();
    const ticketId = await openNotice(now);

    const rows = await getSupportPerformanceRows(database, {
      previousSince: new Date(now.getTime() - 60_000),
      since: new Date(now.getTime() - 60_000),
      now: new Date(now.getTime() + 1000),
    });

    expect(rows.opened.map((row) => row.ticketId)).not.toContain(ticketId);
  });
});

describe("lastAdminActionAt", () => {
  it("finds the admin's latest action of that kind inside the window only", async () => {
    const action = `test_action_${randomUUID()}`;
    await recordAdminEvent(database, { adminId: teamMember, userId: reseller, action });

    const recent = await lastAdminActionAt(database, {
      adminId: teamMember,
      action,
      since: new Date(Date.now() - 60_000),
    });
    const otherAdmin = await lastAdminActionAt(database, {
      adminId: reseller,
      action,
      since: new Date(Date.now() - 60_000),
    });
    const future = await lastAdminActionAt(database, {
      adminId: teamMember,
      action,
      since: new Date(Date.now() + 60_000),
    });

    expect(recent).toBeInstanceOf(Date);
    expect(otherAdmin).toBeNull();
    expect(future).toBeNull();
  });
});
