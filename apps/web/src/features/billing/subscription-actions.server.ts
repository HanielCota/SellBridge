import {
  findBillingHolder,
  findBillingOwnerEmail,
  findLojaProntaBenefit,
  getBillingAccount,
  getBillingCourtesy,
  requireBillingOwner,
  saveBillingAccount,
  type BillingAccountPatch,
  type BillingHolder,
} from "@sellbridge/database/repositories";
import {
  asaasDueDate,
  isAsaasError,
  isPaidCharge,
  type AsaasBillingClient,
  type AsaasCheckoutPayer,
  type AsaasSubscriptionCharge,
} from "@sellbridge/payments/asaas";
import {
  billingPlan,
  courtesyBillingPlan,
  ENTRY_BILLING_PLAN,
  isBillingPlanId,
  isLateSubscription,
  type BillingPlan,
  type BillingPlanId,
} from "@sellbridge/shared/billing";
import { AppError, conflictError, validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { BRAZIL_TIME_ZONE } from "@sellbridge/shared/brazil-time";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { billingClient } from "./billing-config.server";
import type { BillingPayment } from "./billing-payment";
import { billingPaymentOf } from "./billing-pix.server";
import {
  assertNoPendingBillingCreation,
  reserveBillingCreation,
  retireUnpaid,
  UNREACHABLE_MESSAGE,
  withBillingLock,
} from "./billing-lock.server";
import {
  isOpenCharge,
  planDescription,
  readSubscriptionState,
  removeChargeUnlessGone,
  retireLapsedDifference,
} from "./billing-sync.server";
import { CHARGE_REFERENCE, CHECKOUT_REFERENCE, SUBSCRIPTION_REFERENCE } from "./pending-reference";
import { paidMonthCarriedTo } from "./paid-month";
import { planChangeOf, type PlanChange } from "./plan-change";
import { enableSubscriptionInvoices } from "./subscription-invoices.server";
import { upgradeReference } from "./upgrade-reference";

export type BillingPaymentMethod = "pix" | "credit_card";
type BillingAccount = NonNullable<Awaited<ReturnType<typeof getBillingAccount>>>;

const DAY_IN_MS = 86_400_000;

function returnUrl(kind: "sucesso" | "troca" | "cancelado"): string {
  return new URL(`/assinatura?retorno=${kind}`, environment.APP_URL).toString();
}

function dayLabel(date: Date): string {
  return date.toLocaleDateString("pt-BR", {
    timeZone: BRAZIL_TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
  });
}

function monthlyFeeDescription(planId: string): string {
  return `${planDescription(planId)} · mensalidade`;
}

function isLive(account: BillingAccount): boolean {
  const paying = account.status === "active" || account.status === "past_due";
  return account.subscriptionId !== null && !account.cancelAtPeriodEnd && paying;
}

async function liveAccount(tenantId: string): Promise<BillingAccount> {
  const account = await getBillingAccount(database, tenantId);
  assertNoPendingBillingCreation(account?.pendingReference);
  if (account === null || !isLive(account) || account.subscriptionId === null) {
    throw conflictError("Você ainda não tem uma assinatura ativa.");
  }
  // Past the due day a change has no paid month left to be priced on: a bigger plan would be free.
  if (isLateSubscription(account, new Date())) {
    throw conflictError("Pague a mensalidade em aberto antes de mudar a assinatura.");
  }
  return account;
}

async function payerOf(tenantId: string): Promise<{ holder: BillingHolder; email: string }> {
  const [holder, email] = await Promise.all([
    findBillingHolder(database, tenantId),
    findBillingOwnerEmail(database, tenantId),
  ]);
  if (holder === null || email === null) {
    throw validationError(
      "Complete seus dados de cobrança (nome e CPF) em Configurações para assinar.",
    );
  }
  return { holder, email };
}

function registeredName(holder: BillingHolder) {
  if (holder.company !== null) {
    return { name: holder.company.companyName, cpfCnpj: holder.company.cnpj };
  }
  return { name: holder.fullName, cpfCnpj: holder.cpf };
}

/** Asaas fills the checkout only with the whole address and phone; otherwise its page asks. */
function checkoutPayer(holder: BillingHolder, email: string): AsaasCheckoutPayer | null {
  const { address, phone } = holder;
  if (address === null || phone === null) return null;
  return {
    ...registeredName(holder),
    email,
    phone,
    address: address.street,
    addressNumber: address.number,
    complement: address.complement,
    province: address.neighborhood,
    postalCode: address.cep,
    city: address.city,
  };
}

async function ensureSubscriber(
  client: AsaasBillingClient,
  tenantId: string,
  account: BillingAccount | null,
): Promise<string> {
  if (account?.customerId != null) return account.customerId;
  const { holder, email } = await payerOf(tenantId);
  const existing = await client.findSubscriber(tenantId);
  const customerId =
    existing ??
    (await client.createSubscriber({
      ...registeredName(holder),
      email,
      externalReference: tenantId,
    }));
  await saveBillingAccount(database, tenantId, { customerId });
  return customerId;
}

/** A month the account already paid for and still uses, whatever plan comes next. */
function stillInPaidMonth(account: BillingAccount | null, now: Date): boolean {
  if (account?.periodEnd == null || account.periodEnd <= now) return false;
  return account.status === "active" || account.status === "past_due";
}

/**
 * A new Pix subscription takes over at once, except while a month already paid runs that it
 * cannot carry (a dearer plan): then it waits for its first payment and the paid month stays,
 * so an abandoned Pix code costs the reseller nothing.
 */
function pixSubscriptionPatch(
  account: BillingAccount | null,
  plan: BillingPlan,
  subscriptionId: string,
  prepaidUntil: Date | null,
): BillingAccountPatch {
  if (prepaidUntil === null && stillInPaidMonth(account, new Date())) {
    return { pendingPlan: plan.id, pendingReference: `${SUBSCRIPTION_REFERENCE}${subscriptionId}` };
  }
  return {
    subscriptionId,
    plan: plan.id,
    paymentMethod: "pix",
    prepaidUntil,
    cancelAtPeriodEnd: false,
    pendingPlan: null,
    pendingReference: null,
    scheduledPlan: null,
    scheduledPlanAt: null,
    ...(prepaidUntil === null ? { status: "incomplete", periodEnd: null } : {}),
  };
}

async function openPixSubscription(
  client: AsaasBillingClient,
  input: { tenantId: string; account: BillingAccount | null; plan: BillingPlan },
) {
  const prepaidUntil = paidMonthCarriedTo(input.account, input.plan, new Date());
  const firstDueDate =
    prepaidUntil === null
      ? asaasDueDate(new Date(), 0)
      : asaasDueDate(new Date(prepaidUntil.getTime() - DAY_IN_MS), 0);
  const customerId = await ensureSubscriber(client, input.tenantId, input.account);
  const subscription = await reserveBillingCreation(
    input.tenantId,
    input.account?.pendingReference ?? null,
    input.plan.id,
    async (reference) =>
      client.createPixSubscription({
        customerId,
        valueCents: input.plan.priceCents,
        firstDueDate,
        description: planDescription(input.plan.id),
        externalReference: `${input.tenantId}:${reference}`,
      }),
  );
  await saveBillingAccount(
    database,
    input.tenantId,
    pixSubscriptionPatch(input.account, input.plan, subscription.id, prepaidUntil),
  );
  await enableSubscriptionInvoices(client, {
    tenantId: input.tenantId,
    subscriptionId: subscription.id,
    customerId,
    planId: input.plan.id,
  });
  const charges = await client.listSubscriptionCharges(subscription.id);
  const first = charges.find((charge) => charge.status === "PENDING" && charge.invoiceUrl != null);
  if (first?.invoiceUrl == null) {
    throw validationError(
      "O Pix ainda não ficou pronto. Abra a assinatura de novo em alguns segundos.",
    );
  }
  return billingPaymentOf(client, first, monthlyFeeDescription(input.plan.id));
}

async function openCardCheckout(
  client: AsaasBillingClient,
  input: {
    tenantId: string;
    charged: BillingPlan;
    planAfter: BillingPlanId;
    firstDueDate: string;
    previousReference: string | null;
  },
) {
  const { holder, email } = await payerOf(input.tenantId);
  const checkout = {
    itemName: planDescription(input.charged.id),
    description: `Plano ${input.charged.name}, todo mês no cartão`,
    valueCents: input.charged.priceCents,
    firstDueDate: input.firstDueDate,
    successUrl: returnUrl("sucesso"),
    cancelUrl: returnUrl("cancelado"),
  };
  const payer = checkoutPayer(holder, email);
  const created = await reserveBillingCreation(
    input.tenantId,
    input.previousReference,
    input.planAfter,
    async (reference) =>
      createCheckout(
        client,
        { ...checkout, externalReference: `${input.tenantId}:${reference}` },
        payer,
      ),
  );
  await saveBillingAccount(database, input.tenantId, {
    pendingPlan: input.planAfter,
    pendingReference: `${CHECKOUT_REFERENCE}${created.checkoutId}`,
  });
  if (created.url === null) throw validationError("Não foi possível abrir o pagamento agora.");
  return { url: created.url };
}

/** The payer's data fills the page when Asaas accepts it; otherwise its page asks for it. */
async function createCheckout(
  client: AsaasBillingClient,
  checkout: Omit<Parameters<AsaasBillingClient["createRecurringCheckout"]>[0], "payer">,
  payer: AsaasCheckoutPayer | null,
) {
  if (payer === null) return client.createRecurringCheckout({ ...checkout, payer: null });
  try {
    return await client.createRecurringCheckout({ ...checkout, payer });
  } catch (error) {
    if (!isAsaasError(error) || error.status !== 400) throw error;
    logger.info("billing.checkout_prefill_refused", { codes: error.codes });
    return client.createRecurringCheckout({ ...checkout, payer: null });
  }
}

/** A courtesy plan in force is not paid for: subscribing would charge an account that owes nothing. */
async function assertNoCourtesy(tenantId: string): Promise<void> {
  const courtesy = await getBillingCourtesy(database, tenantId);
  if (courtesyBillingPlan(courtesy) === null) return;
  throw conflictError(
    "Sua conta tem um plano por cortesia, sem cobrança. Para mudar de plano, fale com o suporte.",
  );
}

async function assertPlanIsNotIncluded(tenantId: string, plan: BillingPlanId) {
  if (plan !== ENTRY_BILLING_PLAN.id) {
    return;
  }

  const expiresAt = await findLojaProntaBenefit(database, tenantId);
  if (expiresAt && expiresAt > new Date()) {
    throw conflictError("O plano Essencial já está incluído na sua compra da Loja Pronta.");
  }
}

/** The first subscription: Pix paid every month, or a card that renews by itself. */
export async function startSubscription(input: {
  tenantId: string;
  userId: string;
  plan: BillingPlanId;
  method: BillingPaymentMethod;
}) {
  await requireBillingOwner(database, input.tenantId, input.userId);
  const client = billingClient();
  const plan = billingPlan(input.plan);
  return withBillingLock(input.tenantId, async () => {
    const account = await getBillingAccount(database, input.tenantId);
    assertNoPendingBillingCreation(account?.pendingReference);
    await assertNoCourtesy(input.tenantId);
    await assertPlanIsNotIncluded(input.tenantId, input.plan);
    if (account !== null && isLive(account)) {
      throw conflictError("Você já tem um plano. Para trocar, use o botão do plano que você quer.");
    }
    if (account !== null) await retireUnpaid(client, account);
    if (input.method === "pix") {
      return openPixSubscription(client, { tenantId: input.tenantId, account, plan });
    }
    const prepaidUntil = paidMonthCarriedTo(account, plan, new Date());
    const firstDueDate =
      prepaidUntil === null
        ? asaasDueDate(new Date(), 0)
        : asaasDueDate(new Date(prepaidUntil.getTime() - DAY_IN_MS), 0);
    return openCardCheckout(client, {
      tenantId: input.tenantId,
      charged: plan,
      planAfter: plan.id,
      firstDueDate,
      previousReference: account?.pendingReference ?? null,
    });
  });
}

async function planChangeFor(
  client: AsaasBillingClient,
  account: BillingAccount,
  plan: BillingPlanId,
) {
  if (account.subscriptionId === null || !isBillingPlanId(account.plan)) {
    throw conflictError("Você ainda não tem uma assinatura ativa.");
  }
  const { state } = await readSubscriptionState(client, {
    subscriptionId: account.subscriptionId,
    prepaidUntil: account.prepaidUntil,
  });
  return planChangeOf({
    current: billingPlan(account.plan),
    target: billingPlan(plan),
    scheduledPlan: account.scheduledPlan,
    paidPeriod: state.paidPeriod,
    now: new Date(),
  });
}

/** What switching to `plan` costs or when it starts, before the reseller confirms. */
export async function quotePlanChange(input: {
  tenantId: string;
  userId: string;
  plan: BillingPlanId;
}) {
  await requireBillingOwner(database, input.tenantId, input.userId);
  await assertPlanIsNotIncluded(input.tenantId, input.plan);
  const client = billingClient();
  const account = await liveAccount(input.tenantId);
  try {
    return planChangeView(await planChangeFor(client, account, input.plan));
  } catch (error) {
    if (!isAsaasError(error)) throw error;
    throw new AppError("EXTERNAL_PROVIDER", UNREACHABLE_MESSAGE, { cause: error });
  }
}

function planChangeView(change: PlanChange) {
  if (change.kind === "schedule")
    return { kind: change.kind, startsAt: change.startsAt.toISOString() };
  if (change.kind === "upgrade_pay") {
    return {
      kind: change.kind,
      differenceCents: change.differenceCents,
      until: change.until.toISOString(),
    };
  }
  return { kind: change.kind };
}

async function applyPlanChange(
  client: AsaasBillingClient,
  input: { tenantId: string; account: BillingAccount; plan: BillingPlan; change: PlanChange },
): Promise<BillingPayment> {
  const { tenantId, account, plan, change } = input;
  if (change.kind === "keep" || account.subscriptionId === null) return { url: null };
  if (change.kind === "upgrade_pay")
    return openUpgradeCharge(client, { tenantId, account, plan, change });
  // A card checkout or a difference opened before was priced for the plan being left.
  await retireUnpaid(client, { ...account, subscriptionId: null });
  const retired = { pendingPlan: null, pendingReference: null };
  const current = isBillingPlanId(account.plan) ? billingPlan(account.plan) : plan;
  const charged = change.kind === "cancel_schedule" ? current : plan;
  await client.changeSubscriptionValue(account.subscriptionId, {
    valueCents: charged.priceCents,
    description: planDescription(charged.id),
  });
  await enableSubscriptionInvoices(client, {
    tenantId,
    subscriptionId: account.subscriptionId,
    customerId: account.customerId,
    planId: charged.id,
  });
  if (change.kind === "schedule") {
    await saveBillingAccount(database, tenantId, {
      ...retired,
      scheduledPlan: plan.id,
      scheduledPlanAt: change.startsAt,
    });
    return { url: null };
  }
  const now = change.kind === "upgrade_now" ? { plan: plan.id } : {};
  await saveBillingAccount(database, tenantId, {
    ...now,
    ...retired,
    scheduledPlan: null,
    scheduledPlanAt: null,
  });
  return { url: null };
}

/**
 * The charge returns the payer to the subscription page when Asaas accepts the address; an
 * account without its site registered refuses it, and the charge goes without the return.
 */
async function createDifferenceCharge(
  client: AsaasBillingClient,
  charge: Parameters<AsaasBillingClient["createOneOffCharge"]>[0],
) {
  try {
    return await client.createOneOffCharge(charge);
  } catch (error) {
    if (!isAsaasError(error) || error.status !== 400) throw error;
    logger.warn("billing.charge_return_refused", { codes: error.codes });
    return client.createOneOffCharge({ ...charge, successUrl: null });
  }
}

async function openUpgradeCharge(
  client: AsaasBillingClient,
  input: {
    tenantId: string;
    account: BillingAccount;
    plan: BillingPlan;
    change: Extract<PlanChange, { kind: "upgrade_pay" }>;
  },
) {
  const { tenantId, account, plan, change } = input;
  if (account.customerId === null) throw conflictError("Você ainda não tem uma assinatura ativa.");
  await retireUnpaid(client, { ...account, subscriptionId: null });
  const customerId = account.customerId;
  const description = `Diferença para o plano ${plan.name} até ${dayLabel(change.until)}`;
  const charge = await reserveBillingCreation(
    tenantId,
    account.pendingReference,
    plan.id,
    async (reference) =>
      createDifferenceCharge(client, {
        customerId,
        billingType: account.paymentMethod === "credit_card" ? "CREDIT_CARD" : "PIX",
        valueCents: change.differenceCents,
        dueDate: asaasDueDate(new Date(), 0),
        description,
        externalReference: upgradeReference(tenantId, reference, change.until),
        successUrl: returnUrl("troca"),
      }),
  );
  await saveBillingAccount(database, tenantId, {
    pendingPlan: plan.id,
    pendingReference: `${CHARGE_REFERENCE}${charge.id}`,
  });
  if (charge.invoiceUrl == null) throw validationError("Não foi possível abrir o pagamento agora.");
  return billingPaymentOf(client, charge, description);
}

/**
 * Moves an active subscription to another plan: a bigger one now (after paying the difference
 * for the rest of the month, when it reaches Asaas's minimum), a smaller one at the next charge.
 */
export async function changePlan(input: { tenantId: string; userId: string; plan: BillingPlanId }) {
  await requireBillingOwner(database, input.tenantId, input.userId);
  await assertPlanIsNotIncluded(input.tenantId, input.plan);
  const client = billingClient();
  const plan = billingPlan(input.plan);
  return withBillingLock(input.tenantId, async () => {
    const account = await liveAccount(input.tenantId);
    const change = await planChangeFor(client, account, input.plan);
    return applyPlanChange(client, { tenantId: input.tenantId, account, plan, change });
  });
}

/** The first Pix of a subscription that waits for it to take over, still open. */
async function waitingPixCharge(
  client: AsaasBillingClient,
  reference: string | null,
): Promise<AsaasSubscriptionCharge | null> {
  if (reference?.startsWith(SUBSCRIPTION_REFERENCE) !== true) return null;
  const charges = await client.listSubscriptionCharges(
    reference.slice(SUBSCRIPTION_REFERENCE.length),
  );
  const open = charges.find(
    (charge) =>
      (charge.status === "PENDING" || charge.status === "OVERDUE") && charge.invoiceUrl != null,
  );
  return open ?? null;
}

function planNameOf(planId: string | null | undefined): string {
  return planId != null && isBillingPlanId(planId) ? billingPlan(planId).name : "";
}

/** What is waiting for payment, an upgrade difference or the monthly fee, by Pix code or page. */
export async function openPendingPayment(input: {
  tenantId: string;
  userId: string;
}): Promise<BillingPayment> {
  await requireBillingOwner(database, input.tenantId, input.userId);
  const client = billingClient();
  return withBillingLock(input.tenantId, async () => {
    const account = await getBillingAccount(database, input.tenantId);
    const reference = account?.pendingReference ?? null;
    assertNoPendingBillingCreation(reference);
    // A difference whose month is over no longer moves the plan up: it is closed, not offered.
    const lapsed = account !== null && (await retireLapsedDifference(client, account, new Date()));
    if (!lapsed && reference?.startsWith(CHARGE_REFERENCE) === true) {
      const charge = await client.getCharge(reference.slice(CHARGE_REFERENCE.length));
      // A card difference is CONFIRMED before RECEIVED: neither is still waiting for payment.
      if (charge.invoiceUrl != null && !isPaidCharge(charge)) {
        const description = `Diferença para o plano ${planNameOf(account?.pendingPlan)}`;
        return billingPaymentOf(client, charge, description);
      }
    }
    const waiting = await waitingPixCharge(client, reference);
    if (waiting !== null) {
      return billingPaymentOf(client, waiting, monthlyFeeDescription(account?.pendingPlan ?? ""));
    }
    if (account?.subscriptionId == null) throw validationError("Não há pagamento em aberto agora.");
    const { charges, state } = await readSubscriptionState(client, {
      subscriptionId: account.subscriptionId,
      prepaidUntil: account.prepaidUntil,
    });
    if (state.openCharge === null) throw validationError("Não há pagamento em aberto agora.");
    const { current, older } = monthToPay(charges, state.openCharge);
    // Checked first: the older months are closed only when the reseller gets one to pay.
    if (current.invoiceUrl == null) throw validationError("Não há pagamento em aberto agora.");
    for (const charge of older) await removeChargeUnlessGone(client, charge.id);
    return billingPaymentOf(client, current, monthlyFeeDescription(account.plan));
  });
}

/**
 * The month to pay now: the latest unpaid fee already due, or the next one ahead of its due day.
 * Older unpaid months are closed, never paid: a payment for a month already over would not bring
 * the plan back (decision of 05/12/2026).
 */
function monthToPay(
  charges: readonly AsaasSubscriptionCharge[],
  oldestOpen: AsaasSubscriptionCharge,
): { current: AsaasSubscriptionCharge; older: AsaasSubscriptionCharge[] } {
  const today = asaasDueDate(new Date(), 0);
  const unpaid = charges
    .filter((charge) => isOpenCharge(charge) && charge.dueDate >= oldestOpen.dueDate)
    .toSorted((first, second) => second.dueDate.localeCompare(first.dueDate));
  const current = unpaid.find((charge) => charge.dueDate <= today) ?? oldestOpen;
  const older = unpaid.filter((charge) => charge.dueDate < current.dueDate);
  return { current, older };
}

/**
 * Pix from the next charge on, on the same subscription; or a new card (also replacing one),
 * through a checkout whose subscription starts charging when the paid month ends.
 */
export async function changePaymentMethod(input: {
  tenantId: string;
  userId: string;
  method: BillingPaymentMethod;
}) {
  await requireBillingOwner(database, input.tenantId, input.userId);
  const client = billingClient();
  return withBillingLock(input.tenantId, async () => {
    const account = await liveAccount(input.tenantId);
    if (account.subscriptionId === null || !isBillingPlanId(account.plan)) {
      throw conflictError("Você ainda não tem uma assinatura ativa.");
    }
    if (input.method === "pix") {
      if (account.paymentMethod === "pix") throw conflictError("Você já paga com Pix.");
      await client.switchSubscriptionToPix(account.subscriptionId);
      await saveBillingAccount(database, input.tenantId, { paymentMethod: "pix" });
      return { url: null };
    }
    const { state } = await readSubscriptionState(client, {
      subscriptionId: account.subscriptionId,
      prepaidUntil: account.prepaidUntil,
    });
    if (state.paidPeriod === null)
      throw conflictError("Pague a primeira mensalidade antes de trocar o cartão.");
    await retireUnpaid(client, { ...account, subscriptionId: null });
    const nextDue = state.paidPeriod.end;
    // The new card pays from the next charge, which already has a scheduled smaller plan's price.
    const scheduledPlan = account.scheduledPlan;
    const chargedId =
      scheduledPlan !== null && isBillingPlanId(scheduledPlan) ? scheduledPlan : account.plan;
    const charged = billingPlan(chargedId);
    return openCardCheckout(client, {
      tenantId: input.tenantId,
      charged,
      planAfter: account.plan,
      firstDueDate: asaasDueDate(nextDue, 0),
      previousReference: account.pendingReference,
    });
  });
}
