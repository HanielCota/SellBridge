import { randomUUID } from "node:crypto";
import { saveBillingAccount, type BillingAccountPatch } from "@sellbridge/database/repositories";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createBillingTenant,
  storedBillingAccount,
  type BillingTenant,
} from "@/testing/billing-tenant";

const mocks = vi.hoisted(() => ({
  client: {
    findSubscriptionsOfCustomer: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
    listCustomerCharges: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
    listSubscriptionCharges: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
    getSubscription: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    deleteSubscription: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
    deleteCharge: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
    getSubscriptionInvoiceSettings: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    saveSubscriptionInvoiceSettings: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    updateSubscriberContact: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  },
}));
// Only the Asaas HTTP client is a stand-in: repositories, the billing lock and the syncs it
// triggers run on the test Postgres.
vi.mock("@/lib/server/database", () => import("@/testing/real-database"));
vi.mock("@/lib/server/environment", () => ({
  environment: {
    APP_URL: "https://sellbridge.test",
    BILLING_PAST_DUE_GRACE_DAYS: 7,
    DATABASE_URL: process.env.DATABASE_URL,
    NODE_ENV: "test",
    ASAAS_INVOICE_SERVICE_ID: "service-1",
    ASAAS_INVOICE_SERVICE_NAME: "Licenciamento de software",
    ASAAS_INVOICE_ISS_PERCENT: "2",
  },
}));
vi.mock("./billing-config.server", () => ({
  billingClient: () => mocks.client,
  billingEnabled: () => true,
  billingRules: () => ({ transition: null, pastDueGraceDays: 5 }),
}));

import { database } from "@/lib/server/database";
import { billingLockDatabase } from "./billing-lock-database.server";
import { billingSummary } from "./billing.server";
import { creationReference } from "./creation-reference";
import { releaseStuckCreation } from "./stuck-creation.server";

const RUN = randomUUID().slice(0, 8);
const CUS = `cus_stuck_${RUN}`;
const SUB = `sub_stuck_${RUN}`;
const REF = `ref-${RUN}`;
const MINUTE_IN_MS = 60_000;

let tenant: BillingTenant;

async function seedStuck(reservedMinutesAgo: number, overrides: BillingAccountPatch = {}) {
  const reservedAt = new Date(Date.now() - reservedMinutesAgo * MINUTE_IN_MS);
  await saveBillingAccount(database, tenant.tenantId, {
    customerId: CUS,
    subscriptionId: null,
    plan: "pro",
    status: "incomplete",
    periodEnd: null,
    cancelAtPeriodEnd: false,
    paymentMethod: "pix",
    pendingPlan: null,
    pendingReference: creationReference(REF, "pro", reservedAt),
    prepaidUntil: null,
    ...overrides,
  });
}

function createdSubscription() {
  return {
    id: SUB,
    customer: CUS,
    status: "ACTIVE",
    value: 197,
    externalReference: `${tenant.tenantId}:${REF}`,
  };
}

const PAID_FIRST_FEE = {
  id: `pay_first_${RUN}`,
  status: "RECEIVED",
  value: 197,
  dueDate: new Date().toISOString().slice(0, 10),
  paymentDate: new Date().toISOString().slice(0, 10),
};

async function stored() {
  return storedBillingAccount(database, tenant.tenantId);
}

beforeEach(async () => {
  vi.resetAllMocks();
  mocks.client.findSubscriptionsOfCustomer.mockResolvedValue([]);
  mocks.client.listCustomerCharges.mockResolvedValue([]);
  mocks.client.listSubscriptionCharges.mockResolvedValue([]);
  mocks.client.deleteSubscription.mockResolvedValue(true);
  mocks.client.deleteCharge.mockResolvedValue(true);
  mocks.client.getSubscriptionInvoiceSettings.mockResolvedValue({ municipalServiceName: "x" });
  mocks.client.saveSubscriptionInvoiceSettings.mockResolvedValue({});
  mocks.client.updateSubscriberContact.mockResolvedValue({});
  tenant = await createBillingTenant(database);
});

afterEach(async () => {
  await tenant.cleanup();
});

afterAll(async () => {
  await billingLockDatabase().$client.end();
  globalThis.sellbridgeBillingLockDatabase = undefined;
  await database.$client.end();
});

describe("plan page visit", () => {
  it("frees an account stuck creating a subscription Asaas never received", async () => {
    await seedStuck(15);

    await billingSummary(tenant.tenantId, tenant.ownerId);

    expect((await stored()).pendingReference).toBeNull();
  });
});

describe("releaseStuckCreation", () => {
  it("frees the account when Asaas created nothing", async () => {
    await seedStuck(15);

    await releaseStuckCreation(tenant.tenantId);

    expect((await stored()).pendingReference).toBeNull();
  });

  it("frees an account stuck since before the plan was kept with the reservation", async () => {
    await seedStuck(0, { pendingReference: `creating:${REF}` });

    await releaseStuckCreation(tenant.tenantId);

    expect((await stored()).pendingReference).toBeNull();
  });

  it("leaves a creation whose answer may still come", async () => {
    await seedStuck(2);

    await releaseStuckCreation(tenant.tenantId);

    expect((await stored()).pendingReference).toMatch(/^creating:/);
    expect(mocks.client.findSubscriptionsOfCustomer).not.toHaveBeenCalled();
  });

  it("closes an unpaid subscription Asaas created and frees the account", async () => {
    await seedStuck(15);
    mocks.client.findSubscriptionsOfCustomer.mockResolvedValue([createdSubscription()]);

    await releaseStuckCreation(tenant.tenantId);

    expect(mocks.client.deleteSubscription).toHaveBeenCalledWith(SUB);
    expect((await stored()).pendingReference).toBeNull();
  });

  it("keeps a subscription whose card payment Asaas is still analysing", async () => {
    await seedStuck(15);
    mocks.client.findSubscriptionsOfCustomer.mockResolvedValue([createdSubscription()]);
    mocks.client.listSubscriptionCharges.mockResolvedValue([
      { ...PAID_FIRST_FEE, status: "AWAITING_RISK_ANALYSIS", paymentDate: null },
    ]);

    await releaseStuckCreation(tenant.tenantId);

    expect(mocks.client.deleteSubscription).not.toHaveBeenCalled();
    expect((await stored()).pendingReference).toMatch(/^creating:/);
  });

  it("frees the account when the plan difference was already given back", async () => {
    await seedStuck(15);
    mocks.client.listCustomerCharges.mockResolvedValue([
      {
        id: `pay_diff_${RUN}`,
        status: "REFUNDED",
        value: 50,
        dueDate: new Date().toISOString().slice(0, 10),
        externalReference: `upgrade:${tenant.tenantId}:${REF}:${Date.now() + 86_400_000}`,
      },
    ]);

    await releaseStuckCreation(tenant.tenantId);

    expect(mocks.client.deleteCharge).not.toHaveBeenCalled();
    expect((await stored()).pendingReference).toBeNull();
  });

  it("closes an unpaid plan difference Asaas created and frees the account", async () => {
    await seedStuck(15);
    const difference = {
      id: `pay_diff_${RUN}`,
      status: "PENDING",
      value: 50,
      dueDate: new Date().toISOString().slice(0, 10),
      externalReference: `upgrade:${tenant.tenantId}:${REF}:${Date.now() + 86_400_000}`,
    };
    mocks.client.listCustomerCharges.mockResolvedValue([difference]);

    await releaseStuckCreation(tenant.tenantId);

    expect(mocks.client.deleteCharge).toHaveBeenCalledWith(difference.id);
    expect((await stored()).pendingReference).toBeNull();
  });

  it("makes a paid subscription the account's plan", async () => {
    await seedStuck(15, { plan: "start" });
    mocks.client.findSubscriptionsOfCustomer.mockResolvedValue([createdSubscription()]);
    mocks.client.getSubscription.mockResolvedValue(createdSubscription());
    mocks.client.listSubscriptionCharges.mockResolvedValue([PAID_FIRST_FEE]);

    await releaseStuckCreation(tenant.tenantId);

    expect(mocks.client.deleteSubscription).not.toHaveBeenCalled();
    expect(await stored()).toMatchObject({
      subscriptionId: SUB,
      plan: "pro",
      status: "active",
      pendingReference: null,
    });
  });

  it("keeps a paid creation of an unknown plan for the team", async () => {
    await seedStuck(0, { pendingReference: `creating:${REF}` });
    mocks.client.findSubscriptionsOfCustomer.mockResolvedValue([createdSubscription()]);
    mocks.client.listSubscriptionCharges.mockResolvedValue([PAID_FIRST_FEE]);

    await releaseStuckCreation(tenant.tenantId);

    expect(mocks.client.deleteSubscription).not.toHaveBeenCalled();
    expect((await stored()).pendingReference).toBe(`creating:${REF}`);
  });
});
