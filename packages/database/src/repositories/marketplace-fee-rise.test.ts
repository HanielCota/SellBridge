import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { member, notificationDeliveries, notificationPreferences } from "../schema/index.ts";
import { createTestDatabase, createTestTenantPair, createTestUsers } from "../testing/fixtures.ts";
import { notifyMarketplaceFeeRise } from "./marketplace-fee-rise.ts";
import { claimDueNotificationDeliveries } from "./notification-deliveries.ts";
import { listNotificationEvents } from "./notifications.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenantPair>>;
let users: Awaited<ReturnType<typeof createTestUsers>>;
let userId = "";

async function bell(tenantId = tenants.tenantA) {
  const { events } = await listNotificationEvents(database, {
    tenantId,
    userId,
    reviewableSince: new Date(),
  });
  return events.filter((event) => event.kind === "marketplace_fee_raised");
}

async function tell(change: string) {
  return notifyMarketplaceFeeRise(database, {
    tenantId: tenants.tenantA,
    channel: "shopee",
    change,
  });
}

beforeAll(async () => {
  tenants = await createTestTenantPair(database);
  users = await createTestUsers(database, 1);
  userId = users.ids[0] ?? "";
  await database.insert(member).values({
    id: randomUUID(),
    organizationId: tenants.tenantA,
    userId,
    role: "owner",
    createdAt: new Date(),
  });
});

beforeEach(async () => {
  await database
    .delete(notificationDeliveries)
    .where(eq(notificationDeliveries.recipientId, userId));
  await database.delete(notificationPreferences).where(eq(notificationPreferences.userId, userId));
});

afterAll(async () => {
  await tenants.cleanup();
  await users.cleanup();
  await database.$client.end();
});

describe("notifyMarketplaceFeeRise", () => {
  it("shows the rise once in the bell of the reseller's workspace", async () => {
    const told = [await tell("a"), await tell("a")];

    expect(told).toEqual([true, false]);
    expect(await bell()).toMatchObject([
      {
        title: "A tarifa da Shopee subiu",
        detail: "Anúncios no ar, mas com lucro menor.",
      },
    ]);
    expect(await bell(tenants.tenantB)).toEqual([]);
  });

  it("tells again of another rise", async () => {
    await tell("a");

    expect(await tell("b")).toBe(true);
    expect(await bell()).toHaveLength(2);
  });

  it("queues nothing to send while the person has not asked for the e-mail", async () => {
    await tell("a");

    const due = await claimDueNotificationDeliveries(database, {
      now: new Date(),
      limit: 10,
      leaseMilliseconds: 1_000,
      tenantId: tenants.tenantA,
    });

    expect(due).toEqual([]);
  });

  it("e-mails who turned the e-mail on", async () => {
    await database
      .insert(notificationPreferences)
      .values({ userId, event: "marketplace_fee_raised", channel: "email", enabled: true });

    await tell("a");

    const emails = await database
      .select({ status: notificationDeliveries.status })
      .from(notificationDeliveries)
      .where(
        and(
          eq(notificationDeliveries.recipientId, userId),
          eq(notificationDeliveries.channel, "email"),
        ),
      );
    expect(emails).toEqual([{ status: "pending" }]);
  });
});
