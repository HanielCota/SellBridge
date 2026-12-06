import {
  getBillingAccount,
  saveBillingAccount,
  settlePendingReference,
} from "@sellbridge/database/repositories";
import {
  isAsaasError,
  isPaidCharge,
  type AsaasBillingClient,
  type AsaasSubscription,
  type AsaasSubscriptionCharge,
} from "@sellbridge/payments/asaas";
import type { BillingPlanId } from "@sellbridge/shared/billing";
import { logger } from "@sellbridge/shared/logger";
import { database } from "@/lib/server/database";
import { billingClient } from "./billing-config.server";
import { withBillingLock } from "./billing-lock.server";
import {
  isGivenBackCharge,
  isOpenCharge,
  removeChargeUnlessGone,
  syncBillingSubscription,
  syncUpgradeCharge,
} from "./billing-sync.server";
import { pendingCreationOf, type PendingCreation } from "./creation-reference";
import { CHARGE_REFERENCE, SUBSCRIPTION_REFERENCE } from "./pending-reference";
import { UPGRADE_REFERENCE } from "./upgrade-reference";

type BillingAccount = NonNullable<Awaited<ReturnType<typeof getBillingAccount>>>;

/** Long past any answer Asaas could still send for the creation. */
const STUCK_AFTER_IN_MS = 10 * 60 * 1000;
/** Still stuck a day later: the team is told. */
const TELL_SUPPORT_AFTER_IN_MS = 24 * 60 * 60 * 1000;

/** What Asaas holds from the creation, found by the reference sent with it. */
interface CreatedAtAsaas {
  readonly subscriptions: AsaasSubscription[];
  readonly differences: AsaasSubscriptionCharge[];
}

function isStuck(creation: PendingCreation, now: Date): boolean {
  if (creation.reservedAt === null) return true;
  return now.getTime() - creation.reservedAt.getTime() >= STUCK_AFTER_IN_MS;
}

async function findCreated(
  client: AsaasBillingClient,
  input: { tenantId: string; customerId: string | null; reference: string },
): Promise<CreatedAtAsaas> {
  if (input.customerId === null) return { subscriptions: [], differences: [] };
  const [subscriptions, charges] = await Promise.all([
    client.findSubscriptionsOfCustomer(input.customerId),
    client.listCustomerCharges(input.customerId),
  ]);
  const subscriptionReference = `${input.tenantId}:${input.reference}`;
  const differencePrefix = `${UPGRADE_REFERENCE}${input.tenantId}:${input.reference}:`;
  return {
    subscriptions: subscriptions.filter(
      (subscription) =>
        subscription.deleted !== true && subscription.externalReference === subscriptionReference,
    ),
    differences: charges.filter(
      (charge) =>
        charge.deleted !== true && charge.externalReference?.startsWith(differencePrefix) === true,
    ),
  };
}

/** Neither paid, open nor over (a card in risk analysis, say): Asaas may still confirm it. */
function isUndecidedCharge(charge: AsaasSubscriptionCharge): boolean {
  return !isPaidCharge(charge) && !isOpenCharge(charge) && !isGivenBackCharge(charge);
}

async function removeSubscriptionUnlessGone(client: AsaasBillingClient, subscriptionId: string) {
  try {
    await client.deleteSubscription(subscriptionId);
  } catch (error) {
    if (isAsaasError(error) && error.status === 404) return;
    throw error;
  }
}

/** A paid subscription or difference becomes what the account waits on, then is applied. */
async function bindPaid(
  account: BillingAccount,
  planId: BillingPlanId,
  paid: { subscriptionId: string } | { chargeId: string },
): Promise<void> {
  const pendingReference =
    "subscriptionId" in paid
      ? `${SUBSCRIPTION_REFERENCE}${paid.subscriptionId}`
      : `${CHARGE_REFERENCE}${paid.chargeId}`;
  await saveBillingAccount(database, account.tenantId, { pendingPlan: planId, pendingReference });
  if ("subscriptionId" in paid) {
    await syncBillingSubscription({ subscriptionId: paid.subscriptionId, eventId: null });
    return;
  }
  await syncUpgradeCharge({ chargeId: paid.chargeId, eventId: null });
}

/** The first paid creation, if any; unpaid ones are closed at Asaas on the way. */
async function closeUnpaid(
  client: AsaasBillingClient,
  created: CreatedAtAsaas,
): Promise<{ subscriptionId: string } | { chargeId: string } | "waiting" | null> {
  for (const subscription of created.subscriptions) {
    const charges = await client.listSubscriptionCharges(subscription.id);
    if (charges.some(isPaidCharge)) return { subscriptionId: subscription.id };
    // Deleting it now could lose a card payment Asaas confirms later.
    if (charges.some(isUndecidedCharge)) return "waiting";
    await removeSubscriptionUnlessGone(client, subscription.id);
  }
  for (const charge of created.differences) {
    if (isPaidCharge(charge)) return { chargeId: charge.id };
    if (isUndecidedCharge(charge)) return "waiting";
    if (isOpenCharge(charge)) await removeChargeUnlessGone(client, charge.id);
  }
  return null;
}

function reportStillStuck(account: BillingAccount, creation: PendingCreation, reason: string) {
  const since = creation.reservedAt;
  if (since !== null && Date.now() - since.getTime() < TELL_SUPPORT_AFTER_IN_MS) return;
  logger.error("billing.creation_stuck", {
    problemKey: `creation-stuck:${account.tenantId}`,
    tenantId: account.tenantId,
    reason,
  });
}

async function release(
  client: AsaasBillingClient,
  account: BillingAccount,
  creation: PendingCreation,
): Promise<void> {
  const created = await findCreated(client, {
    tenantId: account.tenantId,
    customerId: account.customerId,
    reference: creation.reference,
  });
  const paid = await closeUnpaid(client, created);
  if (paid === "waiting") {
    reportStillStuck(
      account,
      creation,
      "Um pagamento da assinatura ainda está em análise no Asaas.",
    );
    return;
  }
  if (paid === null) {
    await settlePendingReference(database, {
      tenantId: account.tenantId,
      reference: account.pendingReference ?? "",
    });
    logger.info("billing.creation_released", { tenantId: account.tenantId });
    return;
  }
  if (creation.planId === null) {
    reportStillStuck(
      account,
      creation,
      "O Asaas criou e recebeu o pagamento, mas não sabemos de qual plano. Confira no Asaas e acerte o plano do revendedor.",
    );
    return;
  }
  await bindPaid(account, creation.planId, paid);
}

/**
 * A plan creation whose answer from Asaas was lost leaves the account waiting for good. Once
 * that answer can no longer come, Asaas is asked what was created: nothing frees the account,
 * something unpaid is closed and frees it, something paid becomes the account's plan. Asaas out
 * of reach leaves it as it is for the next visit.
 */
export async function releaseStuckCreation(tenantId: string): Promise<void> {
  const client = billingClient();
  await withBillingLock(tenantId, async () => {
    const account = await getBillingAccount(database, tenantId);
    if (account === null) return;
    const creation = pendingCreationOf(account.pendingReference);
    if (creation === null || !isStuck(creation, new Date())) return;
    try {
      await release(client, account, creation);
    } catch (error) {
      if (!isAsaasError(error)) throw error;
      reportStillStuck(account, creation, "O Asaas não respondeu ao destravar a assinatura.");
      throw error;
    }
  });
}
