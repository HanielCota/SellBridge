import { randomUUID } from "node:crypto";
import { saveBillingAccount, type BillingAccountPatch } from "@sellbridge/database/repositories";
import { billingAccounts } from "@sellbridge/database/schema";
import { logger } from "@sellbridge/shared/logger";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createBillingTenant,
  isBillingEventStored,
  storedBillingAccount,
  TEST_BILLING_ADDRESS,
  type BillingTenant,
} from "@/testing/billing-tenant";

const mocks = vi.hoisted(() => ({
  client: {
    getSubscription: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    listSubscriptionCharges: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
    deleteSubscription: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
    getCharge: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    changeSubscriptionValue: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    refundCharge: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    deleteCharge: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
    getSubscriptionInvoiceSettings: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    saveSubscriptionInvoiceSettings: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    updateSubscriberContact: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    listSubscriptionInvoices: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
    scheduleChargeInvoice: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
  },
}));
// Only the Asaas HTTP client is a stand-in: repositories and transactions run on the test Postgres.
vi.mock("@/lib/server/database", () => import("@/testing/real-database"));
vi.mock("@/lib/server/environment", () => ({
  environment: {
    BILLING_PAST_DUE_GRACE_DAYS: 7,
    ASAAS_INVOICE_SERVICE_ID: "service-1",
    ASAAS_INVOICE_SERVICE_NAME: "Licenciamento de software",
    ASAAS_INVOICE_ISS_PERCENT: "2",
  },
}));
vi.mock("./billing-config.server", () => ({ billingClient: () => mocks.client }));

import { database } from "@/lib/server/database";
import { syncBillingSubscription, syncUpgradeCharge } from "./billing-sync.server";

// Unique per run: accounts are found by these ids, whatever tenant holds them.
const RUN = randomUUID().slice(0, 8);
const SUB_OLD = `sub_old_${RUN}`;
const SUB_WAITING = `sub_waiting_${RUN}`;
const SUB_CARD = `sub_card_${RUN}`;
const CUS_PIX = `cus_pix_${RUN}`;
const CUS_CARD = `cus_card_${RUN}`;
const CHECKOUT = `chk_${RUN}`;
const PAY_DIFF = `pay_diff_${RUN}`;

const PAID_UNTIL = new Date(Date.now() + 10 * 86_400_000);
const INVOICE_CONTACT = {
  address: TEST_BILLING_ADDRESS.street,
  addressNumber: TEST_BILLING_ADDRESS.number,
  complement: TEST_BILLING_ADDRESS.complement,
  province: TEST_BILLING_ADDRESS.neighborhood,
  postalCode: TEST_BILLING_ADDRESS.cep,
};

let tenant: BillingTenant;

function eventId(name: string): string {
  return `${name}:${tenant.tenantId}`;
}

async function seedAccount(overrides: BillingAccountPatch = {}) {
  await saveBillingAccount(database, tenant.tenantId, {
    customerId: CUS_PIX,
    subscriptionId: SUB_OLD,
    plan: "pro",
    status: "active",
    periodEnd: PAID_UNTIL,
    cancelAtPeriodEnd: false,
    paymentMethod: "pix",
    scheduledPlan: null,
    scheduledPlanAt: null,
    pendingPlan: null,
    pendingReference: null,
    prepaidUntil: null,
    ...overrides,
  });
}

async function stored() {
  return storedBillingAccount(database, tenant.tenantId);
}

/** The pro subscription renewing while an elite difference is still pending. */
async function renewal() {
  mocks.client.getSubscription.mockResolvedValue({
    id: SUB_OLD,
    customer: CUS_PIX,
    status: "ACTIVE",
    value: 197,
  });
  await seedAccount({ pendingPlan: "elite", pendingReference: `charge:${PAY_DIFF}` });
}

/** A paid, cancelled Start month while a dearer Elite Pix waits for its first payment. */
async function seedWaitingAccount(overrides: BillingAccountPatch = {}) {
  await seedAccount({
    plan: "start",
    cancelAtPeriodEnd: true,
    pendingPlan: "elite",
    pendingReference: `subscription:${SUB_WAITING}`,
    ...overrides,
  });
}

/** A card checkout's subscription, bound by the checkout it came from. */
function cardSubscription(value = 197) {
  mocks.client.getSubscription.mockResolvedValue({
    id: SUB_CARD,
    customer: CUS_CARD,
    status: "ACTIVE",
    value,
    checkoutSession: CHECKOUT,
  });
}

beforeEach(async () => {
  vi.resetAllMocks();
  mocks.client.listSubscriptionCharges.mockResolvedValue([]);
  mocks.client.deleteSubscription.mockResolvedValue(true);
  mocks.client.deleteCharge.mockResolvedValue(true);
  mocks.client.refundCharge.mockResolvedValue({});
  mocks.client.changeSubscriptionValue.mockResolvedValue({});
  // Settings already there: the invoice setup only rewrites them.
  mocks.client.getSubscriptionInvoiceSettings.mockResolvedValue({ municipalServiceName: "x" });
  mocks.client.saveSubscriptionInvoiceSettings.mockResolvedValue({});
  mocks.client.updateSubscriberContact.mockResolvedValue({});
  tenant = await createBillingTenant(database);
});

afterEach(async () => {
  await tenant.cleanup();
});

afterAll(async () => {
  await database.$client.end();
});

describe("subscription read back from Asaas", () => {
  it("ignores a subscription that belongs to no account", async () => {
    await seedAccount();
    const before = await stored();
    mocks.client.getSubscription.mockResolvedValue({
      id: `sub_x_${RUN}`,
      customer: `cus_x_${RUN}`,
      status: "ACTIVE",
      value: 97,
    });

    await syncBillingSubscription({ subscriptionId: `sub_x_${RUN}`, eventId: eventId("evt_1") });

    expect(await stored()).toEqual(before);
    expect(await isBillingEventStored(database, eventId("evt_1"))).toBe(false);
  });

  it("reports a card checkout subscription no account waits on, moving no money", async () => {
    await seedAccount();
    const before = await stored();
    mocks.client.getSubscription.mockResolvedValue({
      id: `sub_orphan_${RUN}`,
      customer: CUS_CARD,
      status: "ACTIVE",
      value: 197,
      checkoutSession: `chk_cancelled_${RUN}`,
    });
    mocks.client.listSubscriptionCharges.mockResolvedValue([
      { id: "pay_card", status: "CONFIRMED", value: 197, dueDate: "2026-11-20" },
    ]);

    const reported = vi.spyOn(logger, "error").mockImplementation(() => undefined);

    await syncBillingSubscription({
      subscriptionId: `sub_orphan_${RUN}`,
      eventId: eventId("evt_orphan"),
    });

    expect(mocks.client.refundCharge).not.toHaveBeenCalled();
    expect(mocks.client.deleteSubscription).not.toHaveBeenCalled();
    expect(await stored()).toEqual(before);
    expect(await isBillingEventStored(database, eventId("evt_orphan"))).toBe(false);
    expect(reported).toHaveBeenCalledWith(
      "billing.orphan_checkout_subscription",
      expect.objectContaining({
        problemKey: `orphan-checkout:sub_orphan_${RUN}`,
        subscriptionId: `sub_orphan_${RUN}`,
        customerId: CUS_CARD,
        checkoutId: `chk_cancelled_${RUN}`,
      }),
    );
    reported.mockRestore();
  });

  it("leaves alone a subscription that is already over or never came from a checkout", async () => {
    mocks.client.getSubscription.mockResolvedValue({
      id: `sub_gone_${RUN}`,
      customer: CUS_CARD,
      status: "INACTIVE",
      value: 197,
      deleted: true,
      checkoutSession: `chk_old_${RUN}`,
    });

    await syncBillingSubscription({
      subscriptionId: `sub_gone_${RUN}`,
      eventId: eventId("evt_gone"),
    });

    expect(mocks.client.refundCharge).not.toHaveBeenCalled();
    expect(mocks.client.deleteSubscription).not.toHaveBeenCalled();
    expect(await isBillingEventStored(database, eventId("evt_gone"))).toBe(false);
  });

  describe("a dearer plan's Pix subscription waiting for its first payment", () => {
    beforeEach(() => {
      mocks.client.getSubscription.mockResolvedValue({
        id: SUB_WAITING,
        customer: CUS_PIX,
        status: "ACTIVE",
        value: 997,
        billingType: "PIX",
      });
    });

    it("leaves the paid month alone while that Pix is unpaid", async () => {
      await seedWaitingAccount();
      const before = await stored();
      mocks.client.listSubscriptionCharges.mockResolvedValue([
        { id: "pay_elite", status: "PENDING", value: 997, dueDate: "2026-11-20" },
      ]);

      await syncBillingSubscription({
        subscriptionId: SUB_WAITING,
        eventId: eventId("evt_created"),
      });

      expect(await stored()).toEqual(before);
      expect(await isBillingEventStored(database, eventId("evt_created"))).toBe(false);
      expect(mocks.client.deleteSubscription).not.toHaveBeenCalled();
    });

    it.each([
      ["its first Pix went overdue", "OVERDUE", PAID_UNTIL],
      ["the paid month ran out", "PENDING", new Date(Date.now() - 86_400_000)],
    ])("ends it once %s, leaving the account as it was", async (_label, status, periodEnd) => {
      await seedWaitingAccount({ periodEnd });
      mocks.client.listSubscriptionCharges.mockResolvedValue([
        { id: "pay_elite", status, value: 997, dueDate: "2026-11-20" },
      ]);

      await syncBillingSubscription({
        subscriptionId: SUB_WAITING,
        eventId: eventId("evt_abandoned"),
      });

      expect(mocks.client.deleteSubscription).toHaveBeenCalledWith(SUB_WAITING);
      expect(await stored()).toMatchObject({
        subscriptionId: SUB_OLD,
        plan: "start",
        status: "active",
        periodEnd,
        cancelAtPeriodEnd: true,
        pendingPlan: null,
        pendingReference: null,
        lastEventCreated: 0,
      });
      expect(await isBillingEventStored(database, eventId("evt_abandoned"))).toBe(false);
    });

    const overduePix = { id: "pay_elite", status: "OVERDUE", value: 997, dueDate: "2026-11-20" };
    const paidPix = { ...overduePix, status: "RECEIVED", paymentDate: "2026-11-21" };

    it("does not end it when Asaas has it paid right before ending it", async () => {
      await seedWaitingAccount();
      mocks.client.listSubscriptionCharges
        .mockResolvedValueOnce([overduePix])
        .mockResolvedValueOnce([paidPix]);

      await syncBillingSubscription({
        subscriptionId: SUB_WAITING,
        eventId: eventId("evt_overdue"),
      });

      expect(mocks.client.deleteSubscription).not.toHaveBeenCalled();
      expect(await stored()).toMatchObject({
        pendingPlan: "elite",
        pendingReference: `subscription:${SUB_WAITING}`,
      });
    });

    it("keeps the link and tells the team when it is paid while being ended", async () => {
      await seedWaitingAccount();
      mocks.client.listSubscriptionCharges
        .mockResolvedValueOnce([overduePix])
        .mockResolvedValueOnce([overduePix])
        .mockResolvedValueOnce([paidPix]);
      const reported = vi.spyOn(logger, "error").mockImplementation(() => undefined);

      await syncBillingSubscription({
        subscriptionId: SUB_WAITING,
        eventId: eventId("evt_overdue"),
      });

      expect(mocks.client.deleteSubscription).toHaveBeenCalledWith(SUB_WAITING);
      expect(await stored()).toMatchObject({
        pendingPlan: "elite",
        pendingReference: `subscription:${SUB_WAITING}`,
      });
      expect(reported).toHaveBeenCalledWith(
        "billing.abandoned_pix_paid_while_ending",
        expect.objectContaining({ problemKey: `abandoned-pix:${SUB_WAITING}` }),
      );
      reported.mockRestore();
    });

    const firstPayment = {
      id: "pay_elite",
      status: "RECEIVED",
      value: 997,
      dueDate: "2026-11-20",
      paymentDate: "2026-11-20",
    };

    it("takes over with its first payment and ends the old subscription", async () => {
      await seedWaitingAccount();
      mocks.client.listSubscriptionCharges.mockResolvedValue([firstPayment]);

      await syncBillingSubscription({ subscriptionId: SUB_WAITING, eventId: eventId("evt_paid") });

      expect(await stored()).toMatchObject({
        subscriptionId: SUB_WAITING,
        plan: "elite",
        paymentMethod: "pix",
        pendingPlan: null,
        pendingReference: null,
        prepaidUntil: null,
      });
      expect(await isBillingEventStored(database, eventId("evt_paid"))).toBe(true);
      expect(mocks.client.deleteSubscription).toHaveBeenCalledWith(SUB_OLD);
    });

    it("takes over once when the same notice comes twice", async () => {
      await seedWaitingAccount();
      mocks.client.listSubscriptionCharges.mockResolvedValue([firstPayment]);
      await syncBillingSubscription({ subscriptionId: SUB_WAITING, eventId: eventId("evt_paid") });
      const afterFirst = await stored();

      await syncBillingSubscription({ subscriptionId: SUB_WAITING, eventId: eventId("evt_paid") });

      expect(await stored()).toEqual(afterFirst);
      expect(mocks.client.deleteSubscription).toHaveBeenCalledTimes(1);
    });
  });

  it("binds a card checkout's subscription, keeps the paid month and ends the old one", async () => {
    cardSubscription();
    await seedAccount({ pendingPlan: "pro", pendingReference: `checkout:${CHECKOUT}` });

    await syncBillingSubscription({ subscriptionId: SUB_CARD, eventId: eventId("evt_2") });

    expect(await stored()).toMatchObject({
      subscriptionId: SUB_CARD,
      customerId: CUS_CARD,
      paymentMethod: "credit_card",
      pendingPlan: null,
      pendingReference: null,
      prepaidUntil: PAID_UNTIL,
      status: "active",
      periodEnd: PAID_UNTIL,
    });
    expect(mocks.client.deleteSubscription).toHaveBeenCalledWith(SUB_OLD);
  });

  it("sets up the service invoice of a card subscription once it is bound", async () => {
    cardSubscription();
    await seedAccount({ pendingPlan: "pro", pendingReference: `checkout:${CHECKOUT}` });

    await syncBillingSubscription({ subscriptionId: SUB_CARD, eventId: eventId("evt_2") });

    expect(mocks.client.updateSubscriberContact).toHaveBeenCalledWith(CUS_CARD, {
      email: tenant.ownerEmail,
      ...INVOICE_CONTACT,
    });
    expect(mocks.client.saveSubscriptionInvoiceSettings).toHaveBeenCalledWith(SUB_CARD, {
      service: expect.anything(),
      description: "Assinatura SellBridge, plano Pro",
    });
  });

  it("leaves the service invoice alone on a renewal of the bound subscription", async () => {
    mocks.client.getSubscription.mockResolvedValue({
      id: SUB_OLD,
      customer: CUS_PIX,
      status: "ACTIVE",
      value: 197,
    });
    await seedAccount();

    await syncBillingSubscription({ subscriptionId: SUB_OLD, eventId: eventId("evt_9") });

    expect(await isBillingEventStored(database, eventId("evt_9"))).toBe(true);
    expect(mocks.client.getSubscriptionInvoiceSettings).not.toHaveBeenCalled();
    expect(mocks.client.saveSubscriptionInvoiceSettings).not.toHaveBeenCalled();
  });

  it("stores a renewal notice once, even when Asaas answers differently the second time", async () => {
    mocks.client.getSubscription.mockResolvedValue({
      id: SUB_OLD,
      customer: CUS_PIX,
      status: "ACTIVE",
      value: 197,
    });
    await seedAccount();
    mocks.client.listSubscriptionCharges.mockResolvedValue([
      { id: "pay_1", status: "RECEIVED", value: 197, dueDate: "2026-11-20" },
    ]);
    await syncBillingSubscription({ subscriptionId: SUB_OLD, eventId: eventId("evt_twice") });
    const afterFirst = await stored();
    mocks.client.listSubscriptionCharges.mockResolvedValue([
      { id: "pay_2", status: "OVERDUE", value: 197, dueDate: "2026-11-25" },
    ]);

    await syncBillingSubscription({ subscriptionId: SUB_OLD, eventId: eventId("evt_twice") });

    expect(await stored()).toEqual(afterFirst);
  });

  it("binds a card checkout for a dearer plan without handing it the cheaper paid month", async () => {
    cardSubscription(997);
    await seedAccount({
      plan: "start",
      cancelAtPeriodEnd: true,
      pendingPlan: "elite",
      pendingReference: `checkout:${CHECKOUT}`,
    });

    await syncBillingSubscription({ subscriptionId: SUB_CARD, eventId: eventId("evt_dearer") });

    expect(await stored()).toMatchObject({
      subscriptionId: SUB_CARD,
      plan: "elite",
      prepaidUntil: null,
      periodEnd: null,
    });
  });

  it("does not end the old subscription when a newer read already won", async () => {
    cardSubscription();
    await seedAccount({ pendingReference: `checkout:${CHECKOUT}` });
    await database
      .update(billingAccounts)
      .set({ lastEventCreated: Date.now() + 3_600_000 })
      .where(eq(billingAccounts.tenantId, tenant.tenantId));
    const before = await stored();

    await syncBillingSubscription({ subscriptionId: SUB_CARD, eventId: eventId("evt_3") });

    expect(mocks.client.deleteSubscription).not.toHaveBeenCalled();
    expect(await stored()).toEqual(before);
  });

  it("fails processing if the former subscription cannot be ended", async () => {
    cardSubscription();
    await seedAccount({ pendingReference: `checkout:${CHECKOUT}` });
    const before = await stored();
    mocks.client.deleteSubscription.mockRejectedValueOnce(new Error("Asaas unavailable"));

    await expect(
      syncBillingSubscription({ subscriptionId: SUB_CARD, eventId: eventId("evt_retry") }),
    ).rejects.toThrow("Asaas unavailable");

    // Rolled back: the notice can be processed again, still bound to the old subscription.
    expect(await stored()).toEqual(before);
    expect(await isBillingEventStored(database, eventId("evt_retry"))).toBe(false);
  });

  it("turns a scheduled smaller plan into the plan once its first month is paid", async () => {
    mocks.client.getSubscription.mockResolvedValue({
      id: SUB_OLD,
      customer: CUS_PIX,
      status: "ACTIVE",
      value: 97,
    });
    await seedAccount({
      plan: "elite",
      scheduledPlan: "start",
      scheduledPlanAt: new Date("2026-12-19T03:00:00Z"),
    });
    mocks.client.listSubscriptionCharges.mockResolvedValue([
      { id: "pay_2", status: "RECEIVED", value: 97, dueDate: "2026-12-19" },
    ]);

    await syncBillingSubscription({ subscriptionId: SUB_OLD, eventId: eventId("evt_4") });

    expect(await stored()).toMatchObject({
      plan: "start",
      scheduledPlan: null,
      scheduledPlanAt: null,
    });
  });
});

describe("upgrade difference", () => {
  const paidDifference = {
    id: PAY_DIFF,
    status: "RECEIVED",
    value: 400,
    dueDate: "2026-12-04",
  };

  async function seedWaitingDifference() {
    await seedAccount({ pendingPlan: "elite", pendingReference: `charge:${PAY_DIFF}` });
  }

  it("moves to the bigger plan and its monthly price once the difference is paid", async () => {
    await seedWaitingDifference();
    mocks.client.getCharge.mockResolvedValue(paidDifference);

    await syncUpgradeCharge({ chargeId: PAY_DIFF, eventId: eventId("evt_5") });

    expect(mocks.client.changeSubscriptionValue).toHaveBeenCalledWith(SUB_OLD, {
      valueCents: 99_700,
      description: "SellBridge Elite",
    });
    expect(await stored()).toMatchObject({
      plan: "elite",
      scheduledPlan: null,
      scheduledPlanAt: null,
      pendingPlan: null,
      pendingReference: null,
    });
  });

  it("moves up once when the difference's notice comes twice", async () => {
    await seedWaitingDifference();
    mocks.client.getCharge.mockResolvedValue(paidDifference);
    await syncUpgradeCharge({ chargeId: PAY_DIFF, eventId: eventId("evt_5") });
    const afterFirst = await stored();

    const outcome = await syncUpgradeCharge({ chargeId: PAY_DIFF, eventId: eventId("evt_5") });

    expect(outcome).toBe("not_waiting");
    expect(await stored()).toEqual(afterFirst);
    expect(mocks.client.changeSubscriptionValue).toHaveBeenCalledTimes(1);
  });

  it("names the bigger plan on the service invoice once the difference is paid", async () => {
    await seedWaitingDifference();
    mocks.client.getCharge.mockResolvedValue(paidDifference);

    await syncUpgradeCharge({ chargeId: PAY_DIFF, eventId: eventId("evt_5") });

    expect(mocks.client.updateSubscriberContact).toHaveBeenCalledWith(CUS_PIX, {
      email: tenant.ownerEmail,
      ...INVOICE_CONTACT,
    });
    expect(mocks.client.saveSubscriptionInvoiceSettings).toHaveBeenCalledWith(SUB_OLD, {
      service: expect.anything(),
      description: "Assinatura SellBridge, plano Elite",
    });
  });

  it("moves up even when a renewal read that started later was stored first", async () => {
    await seedWaitingDifference();
    await database
      .update(billingAccounts)
      .set({ lastEventCreated: Date.now() + 3_600_000 })
      .where(eq(billingAccounts.tenantId, tenant.tenantId));
    mocks.client.getCharge.mockResolvedValue(paidDifference);

    const outcome = await syncUpgradeCharge({ chargeId: PAY_DIFF, eventId: eventId("evt_raced") });

    expect(outcome).toBe("applied");
    expect(await stored()).toMatchObject({ plan: "elite", pendingReference: null });
  });

  it("tells the team when a difference replaced by another is paid all the same", async () => {
    await seedAccount();
    const before = await stored();
    mocks.client.getCharge.mockResolvedValue({
      id: `pay_replaced_${RUN}`,
      status: "RECEIVED",
      value: 875.19,
      dueDate: "2026-11-20",
      deleted: true,
      externalReference: `upgrade:${tenant.tenantId}:ref:1797735600000`,
    });
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});

    const outcome = await syncUpgradeCharge({
      chargeId: `pay_replaced_${RUN}`,
      eventId: eventId("evt_old"),
    });

    expect(outcome).toBe("not_waiting");
    expect(await stored()).toEqual(before);
    expect(errors).toHaveBeenCalledWith(
      "billing.replaced_difference_paid",
      expect.objectContaining({
        reason: expect.stringContaining("paga depois que o SellBridge cancelou a cobrança"),
        problemKey: `pay_replaced_${RUN}`,
        tenantId: tenant.tenantId,
      }),
    );
    errors.mockRestore();
  });

  it("stays quiet when a later notice repeats a difference already applied", async () => {
    await seedAccount({ plan: "elite" });
    mocks.client.getCharge.mockResolvedValue(paidDifference);
    const errors = vi.spyOn(logger, "error").mockImplementation(() => {});

    const outcome = await syncUpgradeCharge({ chargeId: PAY_DIFF, eventId: eventId("evt_again") });

    expect(outcome).toBe("not_waiting");
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  // The month the difference covered ended on 2026-12-20 (Brasília).
  const coveredUntil = "ref:1797735600000";

  it("gives back a difference paid only after the month it covered, keeping the plan", async () => {
    await seedWaitingDifference();
    mocks.client.getCharge.mockResolvedValue({
      ...paidDifference,
      paymentDate: "2026-12-20",
      externalReference: `upgrade:${tenant.tenantId}:${coveredUntil}`,
    });

    await syncUpgradeCharge({ chargeId: PAY_DIFF, eventId: eventId("evt_late") });

    expect(mocks.client.refundCharge).toHaveBeenCalledWith(PAY_DIFF, expect.any(String));
    expect(mocks.client.changeSubscriptionValue).not.toHaveBeenCalled();
    expect(await stored()).toMatchObject({
      plan: "pro",
      pendingPlan: null,
      pendingReference: null,
    });
  });

  it("moves up when a card confirmed the difference in time, though its money lands later", async () => {
    await seedWaitingDifference();
    mocks.client.getCharge.mockResolvedValue({
      ...paidDifference,
      confirmedDate: "2026-12-19",
      paymentDate: "2027-01-18",
      externalReference: `upgrade:${tenant.tenantId}:${coveredUntil}`,
    });

    await syncUpgradeCharge({ chargeId: PAY_DIFF, eventId: eventId("evt_card") });

    expect(mocks.client.refundCharge).not.toHaveBeenCalled();
    expect(await stored()).toMatchObject({ plan: "elite", pendingReference: null });
  });

  // The month this older difference covered ended on 2025-12-20.
  const lapsedUntil = "ref:1766199600000";

  it("closes an unpaid difference once the month it covered is over", async () => {
    await renewal();
    mocks.client.getCharge.mockResolvedValue({
      id: PAY_DIFF,
      status: "OVERDUE",
      value: 400,
      dueDate: "2025-12-04",
      externalReference: `upgrade:${tenant.tenantId}:${lapsedUntil}`,
    });

    await syncBillingSubscription({ subscriptionId: SUB_OLD, eventId: eventId("evt_renewal") });

    expect(mocks.client.deleteCharge).toHaveBeenCalledWith(PAY_DIFF);
    expect(await stored()).toMatchObject({
      plan: "pro",
      pendingPlan: null,
      pendingReference: null,
    });
  });

  it("forgets a late difference already given back without deleting it, and still renews", async () => {
    await renewal();
    mocks.client.getCharge.mockResolvedValue({
      id: PAY_DIFF,
      status: "RECEIVED",
      value: 400,
      dueDate: "2025-12-04",
      paymentDate: "2025-12-20",
      externalReference: `upgrade:${tenant.tenantId}:${lapsedUntil}`,
      refunds: [{ status: "PENDING" }],
    });

    await syncBillingSubscription({
      subscriptionId: SUB_OLD,
      eventId: eventId("evt_after_refund"),
    });

    expect(mocks.client.deleteCharge).not.toHaveBeenCalled();
    expect(mocks.client.refundCharge).not.toHaveBeenCalled();
    expect(await stored()).toMatchObject({ pendingPlan: null, pendingReference: null });
    expect(await isBillingEventStored(database, eventId("evt_after_refund"))).toBe(true);
  });

  it("keeps waiting on a lapsed difference whose card is still in risk analysis", async () => {
    await renewal();
    mocks.client.getCharge.mockResolvedValue({
      id: PAY_DIFF,
      status: "AWAITING_RISK_ANALYSIS",
      value: 400,
      dueDate: "2025-12-04",
      externalReference: `upgrade:${tenant.tenantId}:${lapsedUntil}`,
    });

    await syncBillingSubscription({ subscriptionId: SUB_OLD, eventId: eventId("evt_in_review") });

    expect(mocks.client.deleteCharge).not.toHaveBeenCalled();
    expect(await stored()).toMatchObject({
      pendingPlan: "elite",
      pendingReference: `charge:${PAY_DIFF}`,
    });
    expect(await isBillingEventStored(database, eventId("evt_in_review"))).toBe(true);
  });

  it("gives back a late difference the renewal finds before its own notice", async () => {
    await renewal();
    mocks.client.getCharge.mockResolvedValue({
      id: PAY_DIFF,
      status: "RECEIVED",
      value: 400,
      dueDate: "2025-12-04",
      paymentDate: "2025-12-20",
      externalReference: `upgrade:${tenant.tenantId}:${lapsedUntil}`,
    });

    await syncBillingSubscription({
      subscriptionId: SUB_OLD,
      eventId: eventId("evt_renewal_late"),
    });

    expect(mocks.client.refundCharge).toHaveBeenCalledWith(PAY_DIFF, expect.any(String));
    expect(mocks.client.deleteCharge).not.toHaveBeenCalled();
    expect(await stored()).toMatchObject({ plan: "pro", pendingReference: null });
    expect(await isBillingEventStored(database, eventId("evt_renewal_late"))).toBe(true);
  });

  it("waits while the difference is unpaid", async () => {
    await seedWaitingDifference();
    const before = await stored();
    mocks.client.getCharge.mockResolvedValue({ ...paidDifference, status: "PENDING" });

    await syncUpgradeCharge({ chargeId: PAY_DIFF, eventId: eventId("evt_6") });

    expect(mocks.client.changeSubscriptionValue).not.toHaveBeenCalled();
    expect(await stored()).toEqual(before);
  });
});
