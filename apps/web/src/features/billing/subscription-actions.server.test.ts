import { randomUUID } from "node:crypto";
import {
  getBillingAccount,
  saveBillingAccount,
  saveBillingCourtesy,
  saveBillingHolder,
  tryLockBillingCheckout,
  type BillingAccountPatch,
} from "@sellbridge/database/repositories";
import { lojaProntaLinks } from "@sellbridge/database/schema";
import { createTestDatabase } from "@sellbridge/database/testing";
import { logger } from "@sellbridge/shared/logger";
import { afterAll, afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  createBillingTenant,
  storedBillingAccount,
  TEST_BILLING_ADDRESS,
  type BillingTenant,
} from "@/testing/billing-tenant";

const mocks = vi.hoisted(() => ({
  client: {
    findSubscriber: vi.fn<(...input: unknown[]) => Promise<string | null>>(),
    createSubscriber: vi.fn<(...input: unknown[]) => Promise<string>>(),
    createPixSubscription: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    listSubscriptionCharges: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
    getSubscription: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    createRecurringCheckout: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    cancelCheckout: vi.fn<(...input: unknown[]) => Promise<void>>(),
    deleteSubscription: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
    deleteCharge: vi.fn<(...input: unknown[]) => Promise<boolean>>(),
    changeSubscriptionValue: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    createOneOffCharge: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    getCharge: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    refundCharge: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    getPixQrCode: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    findSubscriptionsOfCustomer: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
    getSubscriptionInvoiceSettings: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    saveSubscriptionInvoiceSettings: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    updateSubscriberContact: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
    listSubscriptionInvoices: vi.fn<(...input: unknown[]) => Promise<unknown[]>>(),
    scheduleChargeInvoice: vi.fn<(...input: unknown[]) => Promise<unknown>>(),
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
vi.mock("./billing-config.server", () => ({ billingClient: () => mocks.client }));

import { AsaasError, asaasDueDate, subscriptionBillingState } from "@sellbridge/payments/asaas";
import { database } from "@/lib/server/database";
import { billingLockDatabase } from "./billing-lock-database.server";
import {
  changePaymentMethod,
  changePlan,
  openPendingPayment,
  startSubscription,
} from "./subscription-actions.server";

// Unique per run: accounts are found by these ids, whatever tenant holds them.
const RUN = randomUUID().slice(0, 8);
const CUS_A = `cus_a_${RUN}`;
const SUB_LIVE = `sub_live_${RUN}`;
const SUB_NEW = `sub_new_${RUN}`;
const SUB_WAITING = `sub_waiting_${RUN}`;
const PAY_DIFF = `pay_diff_${RUN}`;
const CHECKOUT = `chk_${RUN}`;

const PIX_SUBSCRIPTION = { id: SUB_NEW, customer: CUS_A, status: "ACTIVE", value: 197 };
const OPEN_PIX = {
  id: "pay_1",
  status: "PENDING",
  value: 197,
  dueDate: "2026-11-19",
  invoiceUrl: "https://asaas.test/i/1",
};
// The month this older difference covered ended on 2025-12-20.
const LAPSED_UNTIL = "ref:1766199600000";

let tenant: BillingTenant;

/** An Asaas due date (YYYY-MM-DD) this many days from now; negative is in the past. */
function dueDaysFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

function ownerInput() {
  return { tenantId: tenant.tenantId, userId: tenant.ownerId, plan: "pro" as const };
}

async function seedAccount(overrides: BillingAccountPatch = {}) {
  await saveBillingAccount(database, tenant.tenantId, {
    customerId: CUS_A,
    subscriptionId: SUB_LIVE,
    plan: "pro",
    status: "active",
    periodEnd: new Date(Date.now() + 10 * 86_400_000),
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

/** A Start month paid up front, cancelled so it does not renew. */
async function seedCancelledStart(status: string, overrides: BillingAccountPatch = {}) {
  await seedAccount({ plan: "start", status, cancelAtPeriodEnd: true, ...overrides });
}

/** Cancelled, with an upgrade difference still waited on. */
async function seedWaitingDifference(overrides: BillingAccountPatch = {}) {
  await seedAccount({
    status: "canceled",
    subscriptionId: null,
    pendingPlan: "elite",
    pendingReference: `charge:${PAY_DIFF}`,
    ...overrides,
  });
}

async function stored() {
  return storedBillingAccount(database, tenant.tenantId);
}

beforeEach(async () => {
  vi.resetAllMocks();
  mocks.client.findSubscriber.mockResolvedValue(null);
  mocks.client.findSubscriptionsOfCustomer.mockResolvedValue([]);
  mocks.client.createSubscriber.mockResolvedValue(CUS_A);
  mocks.client.createPixSubscription.mockResolvedValue(PIX_SUBSCRIPTION);
  mocks.client.listSubscriptionCharges.mockResolvedValue([OPEN_PIX]);
  mocks.client.createRecurringCheckout.mockResolvedValue({
    checkoutId: CHECKOUT,
    url: "https://asaas.test/c/1",
  });
  mocks.client.cancelCheckout.mockResolvedValue();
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
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await tenant.cleanup();
});

afterAll(async () => {
  await billingLockDatabase().$client.end();
  globalThis.sellbridgeBillingLockDatabase = undefined;
  await database.$client.end();
});

describe("first subscription", () => {
  it("stops a replacement when an old checkout could still charge the customer", async () => {
    await seedAccount({
      status: "incomplete",
      subscriptionId: null,
      pendingReference: "checkout:chk_old",
    });
    mocks.client.cancelCheckout.mockRejectedValueOnce(new Error("Asaas unavailable"));

    await expect(startSubscription({ ...ownerInput(), method: "pix" })).rejects.toThrow(
      "Asaas unavailable",
    );

    expect(mocks.client.cancelCheckout).toHaveBeenCalledWith("chk_old");
    expect(mocks.client.createPixSubscription).not.toHaveBeenCalled();
    expect(await stored()).toMatchObject({ pendingReference: "checkout:chk_old" });
  });

  it("syncs a first fee Asaas already received instead of deleting its subscription", async () => {
    await seedAccount({ status: "incomplete", periodEnd: null });
    mocks.client.getSubscription.mockResolvedValue({ ...PIX_SUBSCRIPTION, id: SUB_LIVE });
    mocks.client.listSubscriptionCharges.mockResolvedValue([
      { ...OPEN_PIX, status: "RECEIVED", paymentDate: "2026-11-19" },
    ]);

    await expect(startSubscription({ ...ownerInput(), method: "pix" })).rejects.toMatchObject({
      code: "CONFLICT",
    });

    expect(mocks.client.getSubscription).toHaveBeenCalledWith(SUB_LIVE);
    expect(await stored()).toMatchObject({
      subscriptionId: SUB_LIVE,
      status: "active",
      firstPaidOn: "2026-11-19",
    });
    expect(mocks.client.deleteSubscription).not.toHaveBeenCalled();
    expect(mocks.client.createPixSubscription).not.toHaveBeenCalled();
  });

  it("syncs an upgrade difference Asaas already received instead of deleting it", async () => {
    await seedWaitingDifference();
    mocks.client.getCharge.mockResolvedValue({ ...OPEN_PIX, id: PAY_DIFF, status: "CONFIRMED" });

    await expect(startSubscription({ ...ownerInput(), method: "pix" })).rejects.toMatchObject({
      code: "CONFLICT",
    });

    expect(await stored()).toMatchObject({
      plan: "elite",
      pendingPlan: null,
      pendingReference: null,
    });
    expect(mocks.client.deleteCharge).not.toHaveBeenCalled();
  });

  it("goes on after a difference paid too late was given back, without deleting it", async () => {
    await seedWaitingDifference();
    mocks.client.getCharge.mockResolvedValue({
      ...OPEN_PIX,
      id: PAY_DIFF,
      status: "RECEIVED",
      dueDate: "2025-12-04",
      paymentDate: "2025-12-20",
      externalReference: `upgrade:${tenant.tenantId}:${LAPSED_UNTIL}`,
    });

    await startSubscription({ ...ownerInput(), method: "pix" });

    expect(mocks.client.refundCharge).toHaveBeenCalledWith(PAY_DIFF, expect.any(String));
    expect(mocks.client.deleteCharge).not.toHaveBeenCalled();
    expect(mocks.client.createPixSubscription).toHaveBeenCalled();
    expect(await stored()).toMatchObject({ subscriptionId: SUB_NEW, plan: "pro" });
  });

  it("stops while the difference's card is still in risk analysis, deleting nothing", async () => {
    await seedWaitingDifference();
    mocks.client.getCharge.mockResolvedValue({
      ...OPEN_PIX,
      id: PAY_DIFF,
      status: "AWAITING_RISK_ANALYSIS",
    });

    await expect(startSubscription({ ...ownerInput(), method: "pix" })).rejects.toMatchObject({
      code: "CONFLICT",
    });

    expect(mocks.client.deleteCharge).not.toHaveBeenCalled();
    expect(mocks.client.createPixSubscription).not.toHaveBeenCalled();
    expect(await stored()).toMatchObject({ pendingReference: `charge:${PAY_DIFF}` });
  });

  it("stops and tells the team while the difference is under a chargeback", async () => {
    await seedWaitingDifference();
    mocks.client.getCharge.mockResolvedValue({
      ...OPEN_PIX,
      id: PAY_DIFF,
      status: "CHARGEBACK_REQUESTED",
    });
    const reported = vi.spyOn(logger, "error").mockImplementation(() => undefined);

    await expect(startSubscription({ ...ownerInput(), method: "pix" })).rejects.toMatchObject({
      code: "CONFLICT",
    });

    expect(reported).toHaveBeenCalledWith(
      "billing.difference_in_dispute",
      expect.objectContaining({ problemKey: `difference-dispute:${PAY_DIFF}` }),
    );
    expect(mocks.client.deleteCharge).not.toHaveBeenCalled();
    reported.mockRestore();
  });

  it("stops when a paid difference no longer matches what the account waits on", async () => {
    await seedWaitingDifference({ pendingPlan: null });
    const before = await stored();
    mocks.client.getCharge.mockResolvedValue({ ...OPEN_PIX, id: PAY_DIFF, status: "RECEIVED" });

    await expect(startSubscription({ ...ownerInput(), method: "pix" })).rejects.toMatchObject({
      code: "CONFLICT",
    });

    expect(mocks.client.createPixSubscription).not.toHaveBeenCalled();
    expect(await stored()).toEqual(before);
  });

  it("never deletes a difference Asaas already gave back", async () => {
    await seedWaitingDifference();
    mocks.client.getCharge.mockResolvedValue({
      ...OPEN_PIX,
      id: PAY_DIFF,
      status: "RECEIVED",
      refunds: [{ status: "DONE" }],
    });

    await startSubscription({ ...ownerInput(), method: "pix" });

    expect(mocks.client.deleteCharge).not.toHaveBeenCalled();
    // Read once, and never synced: a sync reads the charge again.
    expect(mocks.client.getCharge).toHaveBeenCalledTimes(1);
    expect(mocks.client.refundCharge).not.toHaveBeenCalled();
    expect(await stored()).toMatchObject({ subscriptionId: SUB_NEW, plan: "pro" });
  });

  it("syncs the subscription a paid card checkout created instead of cancelling the checkout", async () => {
    await seedAccount({
      status: "canceled",
      subscriptionId: null,
      pendingReference: `checkout:${CHECKOUT}`,
    });
    const created = {
      ...PIX_SUBSCRIPTION,
      id: `sub_from_checkout_${RUN}`,
      checkoutSession: CHECKOUT,
    };
    mocks.client.findSubscriptionsOfCustomer.mockResolvedValue([created]);
    mocks.client.getSubscription.mockResolvedValue(created);

    await expect(startSubscription({ ...ownerInput(), method: "pix" })).rejects.toMatchObject({
      code: "CONFLICT",
    });

    expect(await stored()).toMatchObject({
      subscriptionId: `sub_from_checkout_${RUN}`,
      paymentMethod: "credit_card",
      pendingReference: null,
    });
    expect(mocks.client.cancelCheckout).not.toHaveBeenCalled();
  });

  it("deletes an incomplete subscription Asaas still has unpaid", async () => {
    await seedAccount({ status: "incomplete", periodEnd: null });

    await startSubscription({ ...ownerInput(), method: "pix" });

    expect(mocks.client.deleteSubscription).toHaveBeenCalledWith(SUB_LIVE);
    // A sync starts by reading the subscription back.
    expect(mocks.client.getSubscription).not.toHaveBeenCalled();
    expect(await stored()).toMatchObject({ subscriptionId: SUB_NEW, status: "incomplete" });
  });

  it("keeps an uncertain creation reserved and refuses to create a second subscription", async () => {
    mocks.client.createPixSubscription.mockRejectedValueOnce(new Error("Asaas timed out"));

    await expect(startSubscription({ ...ownerInput(), method: "pix" })).rejects.toThrow(
      "Asaas timed out",
    );

    expect((await stored()).pendingReference).toMatch(/^creating:/);

    await expect(startSubscription({ ...ownerInput(), method: "pix" })).rejects.toThrow(
      "ainda não confirmou",
    );
    expect(mocks.client.createPixSubscription).toHaveBeenCalledTimes(1);
  });

  it("refuses to charge an account whose plan is a courtesy in force", async () => {
    await saveBillingCourtesy(database, {
      tenantId: tenant.tenantId,
      plan: "elite",
      expiresAt: null,
      reason: "Parceiro",
      grantedBy: tenant.ownerId,
    });

    const attempt = startSubscription({ ...ownerInput(), method: "pix" });

    await expect(attempt).rejects.toThrow("plano por cortesia");
    expect(mocks.client.createPixSubscription).not.toHaveBeenCalled();
    expect(mocks.client.createRecurringCheckout).not.toHaveBeenCalled();
  });

  it("lets an account subscribe once its courtesy is over", async () => {
    await saveBillingCourtesy(database, {
      tenantId: tenant.tenantId,
      plan: "elite",
      expiresAt: new Date("2020-01-01T03:00:00Z"),
      reason: "Parceiro",
      grantedBy: tenant.ownerId,
    });

    await startSubscription({ ...ownerInput(), method: "pix" });

    expect(mocks.client.createPixSubscription).toHaveBeenCalledTimes(1);
    expect(await stored()).toMatchObject({ subscriptionId: SUB_NEW, plan: "pro" });
  });

  it("denies non-owners before contacting the payment provider", async () => {
    await expect(
      startSubscription({ ...ownerInput(), userId: tenant.memberId, method: "pix" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.client.createSubscriber).not.toHaveBeenCalled();
    expect(mocks.client.createPixSubscription).not.toHaveBeenCalled();
    expect(await getBillingAccount(database, tenant.tenantId)).toBeNull();
  });

  it("opens a Pix subscription at the plan price for the tenant's customer", async () => {
    const result = await startSubscription({ ...ownerInput(), method: "pix" });

    expect(mocks.client.createSubscriber).toHaveBeenCalledWith(
      expect.objectContaining({ cpfCnpj: tenant.cpf, externalReference: tenant.tenantId }),
    );
    expect(mocks.client.createPixSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: CUS_A,
        valueCents: 19_700,
        externalReference: expect.stringMatching(new RegExp(`^${tenant.tenantId}:[a-f0-9-]+$`)),
      }),
    );
    expect(await stored()).toMatchObject({
      customerId: CUS_A,
      subscriptionId: SUB_NEW,
      plan: "pro",
      status: "incomplete",
      pendingReference: null,
    });
    expect(result).toEqual({ url: "https://asaas.test/i/1" });
  });

  it("sets up the service invoice of a new Pix subscription for its plan", async () => {
    await startSubscription({ ...ownerInput(), method: "pix" });

    expect(mocks.client.updateSubscriberContact).toHaveBeenCalledWith(CUS_A, {
      email: tenant.ownerEmail,
      address: TEST_BILLING_ADDRESS.street,
      addressNumber: TEST_BILLING_ADDRESS.number,
      complement: TEST_BILLING_ADDRESS.complement,
      province: TEST_BILLING_ADDRESS.neighborhood,
      postalCode: TEST_BILLING_ADDRESS.cep,
    });
    expect(mocks.client.saveSubscriptionInvoiceSettings).toHaveBeenCalledWith(SUB_NEW, {
      service: expect.anything(),
      description: "Assinatura SellBridge, plano Pro",
    });
  });

  it.each(["pix", "credit_card"] as const)(
    "offers Essencial at R$ 49.90 via %s",
    async (method) => {
      await startSubscription({ ...ownerInput(), plan: "essential", method });

      const create =
        method === "pix"
          ? mocks.client.createPixSubscription
          : mocks.client.createRecurringCheckout;
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ valueCents: 4_990 }));
    },
  );

  it("does not send an Essencial subscription to Asaas while Loja Pronta includes it", async () => {
    vi.stubEnv("SELLBRIDGE_BRIDGE_SECRET", "segredo-de-teste-com-mais-de-32-caracteres");
    vi.stubEnv("LOJA_PRONTA_BRIDGE_ORIGIN", "http://localhost:4450");
    await database.insert(lojaProntaLinks).values({
      subject: `loja-pronta-${RUN}`,
      userId: tenant.ownerId,
      tenantId: tenant.tenantId,
    });
    // The Loja Pronta members' area, over HTTP: the purchase still includes Essencial.
    const bridge = vi.fn<(...input: unknown[]) => Promise<Response>>(
      async () =>
        new Response(
          JSON.stringify({ expiresAt: new Date(Date.now() + 86_400_000).toISOString() }),
        ),
    );
    vi.stubGlobal("fetch", bridge);

    await expect(
      startSubscription({ ...ownerInput(), plan: "essential", method: "pix" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(bridge).toHaveBeenCalledTimes(1);
    expect(mocks.client.createSubscriber).not.toHaveBeenCalled();
    expect(mocks.client.createPixSubscription).not.toHaveBeenCalled();
  });

  it("reuses the customer already bound to the tenant", async () => {
    await seedAccount({ status: "canceled", subscriptionId: null, periodEnd: null });

    await startSubscription({ ...ownerInput(), method: "pix" });

    expect(mocks.client.createSubscriber).not.toHaveBeenCalled();
    expect(mocks.client.createPixSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: CUS_A }),
    );
  });

  describe("after cancelling a paid month", () => {
    const today = asaasDueDate(new Date(), 0);

    it.each(["active", "past_due"])(
      "charges a dearer plan by Pix today, keeping the %s Start month until that Pix is paid",
      async (status) => {
        await seedCancelledStart(status);
        const before = await stored();

        await startSubscription({ ...ownerInput(), plan: "elite", method: "pix" });

        expect(mocks.client.createPixSubscription).toHaveBeenCalledWith(
          expect.objectContaining({ valueCents: 99_700, firstDueDate: today }),
        );
        expect(await stored()).toEqual({
          ...before,
          pendingPlan: "elite",
          pendingReference: `subscription:${SUB_NEW}`,
        });
      },
    );

    it("goes back to the same plan after an abandoned dearer Pix without charging again", async () => {
      await seedCancelledStart("active", {
        pendingPlan: "elite",
        pendingReference: `subscription:${SUB_WAITING}`,
      });
      const before = await stored();

      await startSubscription({ ...ownerInput(), plan: "start", method: "pix" });

      expect(mocks.client.deleteSubscription).toHaveBeenCalledWith(SUB_WAITING);
      expect(mocks.client.createPixSubscription).not.toHaveBeenCalledWith(
        expect.objectContaining({ firstDueDate: today }),
      );
      expect(await stored()).toMatchObject({
        subscriptionId: SUB_NEW,
        plan: "start",
        prepaidUntil: before.periodEnd,
        pendingPlan: null,
        pendingReference: null,
      });
    });

    it("sends the reseller back to the first Pix of the dearer plan still waiting", async () => {
      await seedCancelledStart("active", {
        pendingPlan: "elite",
        pendingReference: `subscription:${SUB_WAITING}`,
      });

      const result = await openPendingPayment({
        tenantId: tenant.tenantId,
        userId: tenant.ownerId,
      });

      expect(mocks.client.listSubscriptionCharges).toHaveBeenCalledWith(SUB_WAITING);
      expect(result).toEqual({ url: OPEN_PIX.invoiceUrl });
    });

    it("opens the waiting Pix of the dearer plan as a code to pay inside SellBridge", async () => {
      await seedCancelledStart("active", {
        pendingPlan: "elite",
        pendingReference: `subscription:${SUB_WAITING}`,
      });
      mocks.client.listSubscriptionCharges.mockResolvedValue([{ ...OPEN_PIX, billingType: "PIX" }]);
      mocks.client.getPixQrCode.mockResolvedValue({ encodedImage: "iVBO", payload: "000201" });

      const result = await openPendingPayment({
        tenantId: tenant.tenantId,
        userId: tenant.ownerId,
      });

      expect(result).toMatchObject({
        url: OPEN_PIX.invoiceUrl,
        pix: {
          paymentId: "pay_1",
          amountCents: 19_700,
          description: "SellBridge Elite · mensalidade",
          copyCode: "000201",
        },
      });
    });

    it("charges a dearer plan by card today", async () => {
      await seedCancelledStart("active");

      await startSubscription({ ...ownerInput(), plan: "elite", method: "credit_card" });

      expect(mocks.client.createRecurringCheckout).toHaveBeenCalledWith(
        expect.objectContaining({ valueCents: 99_700, firstDueDate: today }),
      );
      expect(await stored()).toMatchObject({
        plan: "start",
        subscriptionId: SUB_LIVE,
        pendingPlan: "elite",
        pendingReference: `checkout:${CHECKOUT}`,
      });
    });

    it("lets the same plan start charging when the paid month ends", async () => {
      await seedCancelledStart("active");
      const before = await stored();

      await startSubscription({ ...ownerInput(), plan: "start", method: "pix" });

      expect(mocks.client.createPixSubscription).not.toHaveBeenCalledWith(
        expect.objectContaining({ firstDueDate: today }),
      );
      expect(await stored()).toMatchObject({
        subscriptionId: SUB_NEW,
        plan: "start",
        prepaidUntil: before.periodEnd,
      });
    });
  });

  it("refuses to sell a second subscription to an account with a live one", async () => {
    await seedAccount();
    const before = await stored();

    await expect(startSubscription({ ...ownerInput(), method: "pix" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(mocks.client.createPixSubscription).not.toHaveBeenCalled();
    expect(await stored()).toEqual(before);
  });

  it("closes an unpaid card checkout before opening another", async () => {
    await seedAccount({
      status: "canceled",
      subscriptionId: null,
      pendingReference: "checkout:chk_old",
    });

    await startSubscription({ ...ownerInput(), method: "credit_card" });

    expect(mocks.client.cancelCheckout).toHaveBeenCalledWith("chk_old");
    expect(mocks.client.cancelCheckout.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.client.createRecurringCheckout.mock.invocationCallOrder[0] ?? 0,
    );
    expect(await stored()).toMatchObject({ pendingReference: `checkout:${CHECKOUT}` });
  });

  it("keeps the card checkout waiting on the chosen plan", async () => {
    const result = await startSubscription({ ...ownerInput(), method: "credit_card" });

    expect(await stored()).toMatchObject({
      pendingPlan: "pro",
      pendingReference: `checkout:${CHECKOUT}`,
    });
    expect(result).toEqual({ url: "https://asaas.test/c/1" });
  });

  it("opens the card checkout empty when Asaas refuses the filled-in payer", async () => {
    await saveBillingHolder(database, tenant.tenantId, {
      fullName: "Loja Teste",
      cpf: tenant.cpf ?? "",
      phone: "11991234567",
      address: TEST_BILLING_ADDRESS,
    });
    mocks.client.createRecurringCheckout
      .mockRejectedValueOnce(new AsaasError("refused", { status: 400 }))
      .mockResolvedValueOnce({ checkoutId: CHECKOUT, url: "https://asaas.test/c/2" });

    const result = await startSubscription({ ...ownerInput(), method: "credit_card" });

    expect(mocks.client.createRecurringCheckout).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        payer: expect.objectContaining({ cpfCnpj: tenant.cpf, phone: "11991234567" }),
      }),
    );
    expect(mocks.client.createRecurringCheckout).toHaveBeenLastCalledWith(
      expect.objectContaining({ payer: null }),
    );
    expect(result).toEqual({ url: "https://asaas.test/c/2" });
  });

  it("asks for the billing details before subscribing without a CPF", async () => {
    const withoutDetails = await createBillingTenant(database, { holder: false });
    onTestFinished(async () => withoutDetails.cleanup());

    await expect(
      startSubscription({
        tenantId: withoutDetails.tenantId,
        userId: withoutDetails.ownerId,
        plan: "pro",
        method: "pix",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  // Regression (item 16.a, N5): a subscription change must never hold the organization row.
  it("refuses a second change while one is running, without touching Asaas", async () => {
    // Another request's connection, so the action under test still has the whole pool.
    const otherRequest = createTestDatabase();
    onTestFinished(async () => otherRequest.$client.end());

    await otherRequest.transaction(async (transaction) => {
      expect(await tryLockBillingCheckout(transaction, tenant.tenantId)).toBe(true);

      await expect(startSubscription({ ...ownerInput(), method: "pix" })).rejects.toMatchObject({
        code: "CONFLICT",
      });
    });

    expect(mocks.client.createPixSubscription).not.toHaveBeenCalled();
  });

  it("tells the reseller to try again when Asaas cannot be reached", async () => {
    mocks.client.createPixSubscription.mockRejectedValue(new AsaasError("down", { status: null }));

    await expect(startSubscription({ ...ownerInput(), method: "pix" })).rejects.toMatchObject({
      code: "EXTERNAL_PROVIDER",
    });
  });
});

describe("plan change", () => {
  const paidThisMonth = {
    id: "pay_paid",
    status: "RECEIVED",
    value: 197,
    dueDate: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()),
  };

  beforeEach(async () => {
    await seedAccount();
    mocks.client.getSubscription.mockResolvedValue({ ...PIX_SUBSCRIPTION, id: SUB_LIVE });
    mocks.client.listSubscriptionCharges.mockResolvedValue([paidThisMonth]);
    mocks.client.createOneOffCharge.mockResolvedValue({
      id: PAY_DIFF,
      status: "PENDING",
      value: 800,
      dueDate: paidThisMonth.dueDate,
      invoiceUrl: "https://asaas.test/i/diff",
    });
  });

  it("charges the difference before moving up and leaves the plan until it is paid", async () => {
    const result = await changePlan({ ...ownerInput(), plan: "elite" });

    expect(mocks.client.createOneOffCharge).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: CUS_A,
        billingType: "PIX",
        externalReference: expect.stringMatching(
          new RegExp(`^upgrade:${tenant.tenantId}:[a-f0-9-]+:\\d{13}$`),
        ),
      }),
    );
    expect(await stored()).toMatchObject({
      plan: "pro",
      pendingPlan: "elite",
      pendingReference: `charge:${PAY_DIFF}`,
    });
    expect(mocks.client.changeSubscriptionValue).not.toHaveBeenCalled();
    expect(result).toEqual({ url: "https://asaas.test/i/diff" });
  });

  it("sends the difference without the return when Asaas refuses the return address", async () => {
    mocks.client.createOneOffCharge
      .mockRejectedValueOnce(new AsaasError("no site", { status: 400 }))
      .mockResolvedValueOnce({
        id: PAY_DIFF,
        status: "PENDING",
        value: 800,
        dueDate: paidThisMonth.dueDate,
        invoiceUrl: "https://asaas.test/i/diff",
      });

    const result = await changePlan({ ...ownerInput(), plan: "elite" });

    expect(mocks.client.createOneOffCharge).toHaveBeenLastCalledWith(
      expect.objectContaining({ successUrl: null }),
    );
    expect(result).toEqual({ url: "https://asaas.test/i/diff" });
  });

  it("schedules a smaller plan and charges its price from the next month", async () => {
    await seedAccount({ plan: "elite" });

    const result = await changePlan({ ...ownerInput(), plan: "start" });

    expect(mocks.client.changeSubscriptionValue).toHaveBeenCalledWith(SUB_LIVE, {
      valueCents: 9_700,
      description: "SellBridge Start",
    });
    expect(await stored()).toMatchObject({
      plan: "elite",
      scheduledPlan: "start",
      scheduledPlanAt: expect.any(Date),
    });
    expect(result).toEqual({ url: null });
  });

  it("closes a card checkout priced for the old plan when moving up at once", async () => {
    // An hour before the paid month ends, the difference is below Asaas's minimum charge.
    const paidLastMonth = { ...paidThisMonth, dueDate: "2026-11-05" };
    const { paidPeriod } = subscriptionBillingState({
      subscription: { ...PIX_SUBSCRIPTION, id: SUB_LIVE },
      charges: [paidLastMonth],
      graceDays: 7,
      prepaidUntil: null,
      now: new Date(),
    });
    if (paidPeriod === null) throw new Error("the charge should pay a period");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(paidPeriod.end.getTime() - 3_600_000));
    mocks.client.listSubscriptionCharges.mockResolvedValue([paidLastMonth]);
    await seedAccount({
      paymentMethod: "credit_card",
      pendingPlan: "pro",
      pendingReference: "checkout:chk_card",
    });

    await changePlan({ ...ownerInput(), plan: "business" });

    expect(mocks.client.createOneOffCharge).not.toHaveBeenCalled();
    expect(mocks.client.cancelCheckout).toHaveBeenCalledWith("chk_card");
    expect(await stored()).toMatchObject({
      plan: "business",
      pendingPlan: null,
      pendingReference: null,
    });
  });

  it.each([
    ["scheduling a smaller plan", {}, "start", "start"],
    [
      "undoing a scheduled smaller plan",
      { scheduledPlan: "start", scheduledPlanAt: new Date(Date.now() + 10 * 86_400_000) },
      "elite",
      null,
    ],
  ] as const)(
    "closes a card checkout priced for the old plan when %s",
    async (_label, overrides, target, scheduledPlan) => {
      await seedAccount({
        plan: "elite",
        paymentMethod: "credit_card",
        pendingPlan: "elite",
        pendingReference: "checkout:chk_card",
        ...overrides,
      });

      await changePlan({ ...ownerInput(), plan: target });

      expect(mocks.client.cancelCheckout).toHaveBeenCalledWith("chk_card");
      expect(await stored()).toMatchObject({
        plan: "elite",
        pendingPlan: null,
        pendingReference: null,
        scheduledPlan,
      });
    },
  );

  it("refuses a change while a monthly charge is late", async () => {
    await seedAccount({ status: "past_due" });

    await expect(changePlan({ ...ownerInput(), plan: "elite" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(mocks.client.createOneOffCharge).not.toHaveBeenCalled();
  });

  it("refuses a free move to a bigger plan while the renewal is unpaid and not yet marked late", async () => {
    await seedAccount({ periodEnd: new Date(Date.now() - 3_600_000) });

    await expect(changePlan({ ...ownerInput(), plan: "elite" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(mocks.client.changeSubscriptionValue).not.toHaveBeenCalled();
    expect(await stored()).toMatchObject({ plan: "pro" });
  });

  it.each(["pix", "credit_card"] as const)(
    "refuses to switch the payment to %s while the renewal is unpaid and not yet marked late",
    async (method) => {
      await seedAccount({
        periodEnd: new Date(Date.now() - 3_600_000),
        paymentMethod: method === "pix" ? "credit_card" : "pix",
      });

      await expect(
        changePaymentMethod({ tenantId: tenant.tenantId, userId: tenant.ownerId, method }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(mocks.client.createRecurringCheckout).not.toHaveBeenCalled();
    },
  );

  it("charges a subscription reopened after the due day from today, carrying no grace day", async () => {
    await seedAccount({
      periodEnd: new Date(Date.now() - 3_600_000),
      cancelAtPeriodEnd: true,
    });
    mocks.client.listSubscriptionCharges.mockResolvedValue([
      { ...OPEN_PIX, dueDate: asaasDueDate(new Date(), 0) },
    ]);

    await startSubscription({ ...ownerInput(), method: "pix" });

    expect(mocks.client.createPixSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ firstDueDate: asaasDueDate(new Date(), 0) }),
    );
    expect(await stored()).toMatchObject({ status: "incomplete", periodEnd: null });
  });
});

describe("paying what is open", () => {
  it("closes a difference whose month is over and offers the monthly fee instead", async () => {
    await seedAccount({ pendingPlan: "elite", pendingReference: `charge:${PAY_DIFF}` });
    mocks.client.getCharge.mockResolvedValue({
      id: PAY_DIFF,
      status: "OVERDUE",
      value: 50,
      dueDate: "2025-12-04",
      invoiceUrl: "https://asaas.test/i/diff",
      externalReference: `upgrade:${tenant.tenantId}:${LAPSED_UNTIL}`,
    });
    mocks.client.getSubscription.mockResolvedValue({ ...PIX_SUBSCRIPTION, id: SUB_LIVE });
    mocks.client.listSubscriptionCharges.mockResolvedValue([OPEN_PIX]);

    const result = await openPendingPayment({ tenantId: tenant.tenantId, userId: tenant.ownerId });

    expect(mocks.client.deleteCharge).toHaveBeenCalledWith(PAY_DIFF);
    expect(await stored()).toMatchObject({
      plan: "pro",
      pendingPlan: null,
      pendingReference: null,
    });
    expect(result).toEqual({ url: OPEN_PIX.invoiceUrl });
  });

  it("offers this month's fee and closes older unpaid months", async () => {
    await seedAccount({ status: "past_due", periodEnd: new Date(Date.now() - 86_400_000) });
    const twoMonthsAgo = {
      ...OPEN_PIX,
      id: "pay_old",
      status: "OVERDUE",
      dueDate: dueDaysFromNow(-60),
      invoiceUrl: "https://asaas.test/i/old",
    };
    const thisMonth = {
      ...OPEN_PIX,
      id: "pay_now",
      status: "OVERDUE",
      dueDate: dueDaysFromNow(-30),
      invoiceUrl: "https://asaas.test/i/now",
    };
    mocks.client.getSubscription.mockResolvedValue({ ...PIX_SUBSCRIPTION, id: SUB_LIVE });
    mocks.client.listSubscriptionCharges.mockResolvedValue([thisMonth, twoMonthsAgo]);

    const result = await openPendingPayment({ tenantId: tenant.tenantId, userId: tenant.ownerId });

    expect(result).toEqual({ url: thisMonth.invoiceUrl });
    expect(mocks.client.deleteCharge).toHaveBeenCalledWith("pay_old");
    expect(mocks.client.deleteCharge).not.toHaveBeenCalledWith("pay_now");
  });

  it("keeps the older unpaid months when this month's fee has no payment link", async () => {
    await seedAccount({ status: "past_due", periodEnd: new Date(Date.now() - 86_400_000) });
    const twoMonthsAgo = {
      ...OPEN_PIX,
      id: "pay_old",
      status: "OVERDUE",
      dueDate: dueDaysFromNow(-60),
      invoiceUrl: "https://asaas.test/i/old",
    };
    const thisMonth = {
      ...OPEN_PIX,
      id: "pay_now",
      status: "OVERDUE",
      dueDate: dueDaysFromNow(-30),
      invoiceUrl: null,
    };
    mocks.client.getSubscription.mockResolvedValue({ ...PIX_SUBSCRIPTION, id: SUB_LIVE });
    mocks.client.listSubscriptionCharges.mockResolvedValue([thisMonth, twoMonthsAgo]);

    const opening = openPendingPayment({ tenantId: tenant.tenantId, userId: tenant.ownerId });

    await expect(opening).rejects.toMatchObject({ code: "VALIDATION" });
    expect(mocks.client.deleteCharge).not.toHaveBeenCalled();
  });

  it("offers the next fee ahead of its due date when nothing is late", async () => {
    await seedAccount();
    mocks.client.getSubscription.mockResolvedValue({ ...PIX_SUBSCRIPTION, id: SUB_LIVE });
    mocks.client.listSubscriptionCharges.mockResolvedValue([
      { ...OPEN_PIX, dueDate: dueDaysFromNow(5) },
    ]);

    const result = await openPendingPayment({ tenantId: tenant.tenantId, userId: tenant.ownerId });

    expect(result).toEqual({ url: OPEN_PIX.invoiceUrl });
    expect(mocks.client.deleteCharge).not.toHaveBeenCalled();
  });

  it("never sends the reseller to an upgrade difference the card already paid", async () => {
    await seedAccount({ pendingReference: `charge:${PAY_DIFF}` });
    mocks.client.getCharge.mockResolvedValue({
      id: PAY_DIFF,
      status: "CONFIRMED",
      value: 50,
      dueDate: "2026-11-19",
      invoiceUrl: "https://asaas.test/i/diff",
    });
    mocks.client.getSubscription.mockResolvedValue(PIX_SUBSCRIPTION);
    mocks.client.listSubscriptionCharges.mockResolvedValue([]);

    await expect(
      openPendingPayment({ tenantId: tenant.tenantId, userId: tenant.ownerId }),
    ).rejects.toThrow("Não há pagamento em aberto agora.");
  });
});
