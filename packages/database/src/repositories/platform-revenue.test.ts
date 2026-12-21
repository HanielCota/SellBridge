import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { billingAccounts, billingCourtesies, orders } from "../schema/index.ts";
import { createTestDatabase, createTestTenants, testStoreInput } from "../testing/fixtures.ts";
import {
  countNewSubscribers,
  listBillingCustomers,
  listResellersNearFreeLimit,
  listSubscribers,
  savePlanCharges,
  sumPlanRevenue,
  sumResellerSales,
  type PlanChargeRow,
} from "./platform-revenue.ts";
import { upsertStoreConnection } from "./stores.ts";

const database = createTestDatabase();
let tenants: Awaited<ReturnType<typeof createTestTenants>>;
let paying = "";
let near = "";
let reached = "";
let courtesy = "";
let few = "";
let pastDue = "";

const NOW = new Date("2031-03-10T12:00:00Z");
// Days no other test writes to, so global sums only see this file's rows.
const MARCH_2031 = { fromDate: "2031-03-01", toDate: "2031-03-31" };

function mine(tenantId: string): boolean {
  return tenants.ids.some((id) => id === tenantId);
}

function tenantAt(index: number): string {
  const id = tenants.ids[index];
  if (id === undefined) throw new Error(`No tenant ${index}`);
  return id;
}

async function freeSales(tenantId: string, amount: number) {
  const store = await upsertStoreConnection(database, testStoreInput(tenantId, randomUUID()));
  await database.insert(orders).values(
    Array.from({ length: amount }, (_, index) => ({
      tenantId,
      storeConnectionId: store.id,
      externalOrderId: `ML-${randomUUID().slice(0, 8)}`,
      status: "paid" as const,
      totalCents: 10_000,
      orderedAt: NOW,
      paidAt: NOW,
      freeSaleSlot: index + 1,
    })),
  );
}

function charge(overrides: Partial<PlanChargeRow>): PlanChargeRow {
  return {
    chargeId: `pay_${randomUUID()}`,
    tenantId: paying,
    status: "RECEIVED",
    valueCents: 4990,
    netValueCents: null,
    dueDate: "2031-03-05",
    paidOn: "2031-03-04",
    readAt: NOW,
    ...overrides,
  };
}

beforeAll(async () => {
  tenants = await createTestTenants(database, 6);
  paying = tenantAt(0);
  near = tenantAt(1);
  reached = tenantAt(2);
  courtesy = tenantAt(3);
  few = tenantAt(4);
  pastDue = tenantAt(5);
  await database.insert(billingAccounts).values([
    {
      tenantId: paying,
      customerId: `cus_${randomUUID()}`,
      plan: "start",
      status: "active",
      firstPaidOn: "2031-03-04",
    },
    {
      tenantId: pastDue,
      customerId: `cus_${randomUUID()}`,
      plan: "essential",
      status: "past_due",
      firstPaidOn: "2031-01-20",
    },
    { tenantId: reached, customerId: `cus_${randomUUID()}`, status: "canceled" },
  ]);
  await database
    .insert(billingCourtesies)
    .values({ tenantId: courtesy, plan: "essential", expiresAt: null, reason: "Parceiro" });
  await Promise.all([
    freeSales(paying, 20),
    freeSales(near, 16),
    freeSales(reached, 20),
    freeSales(courtesy, 20),
    freeSales(few, 14),
  ]);
});

afterAll(async () => {
  await tenants.cleanup();
  await database.$client.end();
});

describe("platform revenue", () => {
  it("lists the resellers that have an Asaas payer", async () => {
    const customers = await listBillingCustomers(database);
    const ours = customers.filter((item) => mine(item.tenantId));

    expect(ours.map((item) => item.tenantId).toSorted()).toEqual(
      [paying, pastDue, reached].toSorted(),
    );
  });

  it("sums the plan charges paid in the days and drops a refund read later", async () => {
    const refunded = charge({ valueCents: 9700 });
    await savePlanCharges(database, [
      charge({}),
      refunded,
      charge({ paidOn: "2031-04-01" }),
      charge({ status: "PENDING", paidOn: null }),
    ]);

    await savePlanCharges(database, [{ ...refunded, status: "REFUNDED", paidOn: null }]);
    const revenue = await sumPlanRevenue(database, MARCH_2031);

    expect(revenue).toEqual({ receivedCents: 4990, chargeCount: 1 });
  });

  it("sums what reached the account, and the charged value when Asaas did not say", async () => {
    await savePlanCharges(database, [
      charge({ valueCents: 4990, netValueCents: 4891, paidOn: "2031-05-04" }),
      charge({ valueCents: 9700, netValueCents: null, paidOn: "2031-05-05" }),
    ]);

    const revenue = await sumPlanRevenue(database, {
      fromDate: "2031-05-01",
      toDate: "2031-05-31",
    });

    expect(revenue).toEqual({ receivedCents: 14_591, chargeCount: 2 });
  });

  it("keeps a known net value when a later read omits it for the same amount", async () => {
    const stored = charge({ valueCents: 4990, netValueCents: 4891, paidOn: "2031-06-04" });
    await savePlanCharges(database, [stored]);
    await savePlanCharges(database, [{ ...stored, netValueCents: null }]);

    const days = { fromDate: "2031-06-01", toDate: "2031-06-30" };
    expect(await sumPlanRevenue(database, days)).toEqual({ receivedCents: 4891, chargeCount: 1 });

    await savePlanCharges(database, [{ ...stored, valueCents: 4000, netValueCents: null }]);
    expect(await sumPlanRevenue(database, days)).toEqual({ receivedCents: 4000, chargeCount: 1 });
  });

  it("sums the resellers' sales paid in the window and counts who sold", async () => {
    const window = { from: new Date("2031-03-10T00:00:00Z"), to: new Date("2031-03-11T00:00:00Z") };

    const sales = await sumResellerSales(database, window);

    expect(sales).toEqual({ totalCents: 900_000, orderCount: 90, resellerCount: 5 });
  });

  it("counts the accounts whose first fee was paid in the days", async () => {
    const total = await countNewSubscribers(database, MARCH_2031);

    expect(total).toBe(1);
  });

  it("lists the accounts paying a plan, late ones included", async () => {
    const subscribers = await listSubscribers(database, { limit: 1000 });
    const ours = subscribers.filter((item) => mine(item.tenantId));

    expect(ours).toEqual([
      expect.objectContaining({ tenantId: paying, plan: "start", status: "active" }),
      expect.objectContaining({ tenantId: pastDue, plan: "essential", status: "past_due" }),
    ]);
  });

  it("lists resellers with no plan from 15 free sales, leaving payers and courtesies out", async () => {
    const resellers = await listResellersNearFreeLimit(database, { now: NOW, limit: 1000 });
    const ours = resellers.filter((item) => mine(item.tenantId));

    expect(ours.map((item) => [item.tenantId, item.salesUsed])).toEqual([
      [reached, 20],
      [near, 16],
    ]);
  });
});
