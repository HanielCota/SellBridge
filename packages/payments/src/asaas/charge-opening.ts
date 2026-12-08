import {
  releaseShipmentPaymentReservation,
  savePaymentPreference,
  type ShipmentPayment,
  type SupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import type { SupplierPayMethod } from "@sellbridge/shared/shipment-payments";
import { withAsaasAccount } from "./account-access.ts";
import { chargeMatchesParcel, chargesWithMoneyTaken } from "./charge-state.ts";
import { applyAsaasCharge } from "./charge-sync.ts";
import type { AsaasAccountClient } from "./client.ts";
import type { AsaasContext } from "./context.ts";
import { AsaasError, isAsaasError } from "./http.ts";
import { asaasDueDate } from "./money.ts";
import type { AsaasPayment } from "./schemas.ts";

/** Days the reseller has to pay a charge. */
export const CHARGE_DUE_IN_DAYS = 2;
const DAY_IN_MS = 24 * 60 * 60 * 1000;

export interface AsaasPayer {
  /** SellBridge's id of the reseller: one Asaas customer per reseller in each supplier account. */
  readonly tenantId: string;
  readonly name: string;
  /** Digits only. */
  readonly cpfCnpj: string;
}

export type ChargeOpening =
  | { kind: "opened"; checkoutUrl: string; chargeId: string; dueDate: string | null }
  /** A paid charge already exists for the parcel: it was recorded, no new one was opened. */
  | { kind: "already_paid" };

async function customerId(client: AsaasAccountClient, payer: AsaasPayer): Promise<string> {
  const found = await client.findCustomerId(payer.tenantId);
  if (found !== null) {
    return found;
  }
  return client.createCustomer({
    name: payer.name,
    cpfCnpj: payer.cpfCnpj,
    externalReference: payer.tenantId,
  });
}

const UNPAID_STATUSES = new Set(["PENDING", "OVERDUE"]);

function unpaidCharges(charges: readonly AsaasPayment[]): AsaasPayment[] {
  return charges.filter((charge) => charge.deleted !== true && UNPAID_STATUSES.has(charge.status));
}

/** The reseller pays on this page; a charge without one cannot be handed to them. */
function hasPaymentPage(charge: AsaasPayment): boolean {
  return charge.invoiceUrl !== null && charge.invoiceUrl !== undefined;
}

async function saveCharge(
  context: AsaasContext,
  input: { account: SupplierPaymentAccount; payment: ShipmentPayment; now: Date },
  charge: AsaasPayment,
): Promise<string> {
  const { payment, now } = input;
  const checkoutUrl = charge.invoiceUrl;
  if (checkoutUrl === null || checkoutUrl === undefined) {
    throw new AsaasError(`Asaas charge ${charge.id} came without a payment page`, {
      status: null,
    });
  }
  await savePaymentPreference(context.database, {
    paymentId: payment.id,
    preferenceId: charge.id,
    checkoutUrl,
    checkoutExpiresAt: new Date(now.getTime() + CHARGE_DUE_IN_DAYS * DAY_IN_MS),
    amountCents: payment.amountCents,
    platformFeeCents: payment.platformFeeCents,
    payerFeeCents: payment.payerFeeCents,
    // A supplier's own Asaas account gets the money at once: no guarantee holds it.
    directToSupplier: input.account.ownAccount,
  });
  return checkoutUrl;
}

/**
 * Opens the Asaas charge for a parcel just reserved, in the supplier's account (a subaccount or its
 * own Asaas account), with SellBridge's fee in the split; the reseller pays with the method picked
 * on SellBridge. Asaas has no idempotency key, so the parcel's charges are listed first: a paid one
 * is recorded, an open one asking the same is reused, and one for the other method is removed.
 * A failure before the creation is sent frees the parcel at once, so the reseller can try again.
 */
export async function openAsaasCharge(
  context: AsaasContext,
  input: {
    account: SupplierPaymentAccount;
    payment: ShipmentPayment;
    payer: AsaasPayer;
    payMethod: SupplierPayMethod;
    description: string;
    successUrl: string;
    now: Date;
  },
): Promise<ChargeOpening> {
  const { account, payment } = input;
  const progress: { creationSent: boolean } = { creationSent: false };
  try {
    return await withAsaasAccount(context, account, async (client) => {
      const existing = await client.findCharges(payment.id);
      const paid = chargesWithMoneyTaken(existing);
      if (paid.length > 0) {
        for (const charge of paid) {
          await applyAsaasCharge(context, { account, charge });
        }
        return { kind: "already_paid" };
      }
      const unpaid = unpaidCharges(existing);
      const reusable = unpaid.find(
        (charge) =>
          charge.status === "PENDING" &&
          charge.billingType === input.payMethod &&
          hasPaymentPage(charge) &&
          chargeMatchesParcel(charge, payment, context.settings.walletId),
      );
      // Any other open charge (overdue, for the other method, or not asking what the parcel asks)
      // could still be paid: it goes before the reseller pays, never beside the one that counts.
      for (const stale of unpaid) {
        if (stale.id !== reusable?.id) {
          await client.deleteCharge(stale.id);
        }
      }
      if (reusable !== undefined) {
        return opened(reusable, await saveCharge(context, input, reusable));
      }
      progress.creationSent = true;
      const charge = await createCharge(context, client, input);
      logger.info("asaas.charge_opened", {
        shipmentPaymentId: payment.id,
        payMethod: input.payMethod,
        amountCents: payment.amountCents,
        platformFeeCents: payment.platformFeeCents,
        payerFeeCents: payment.payerFeeCents,
      });
      return opened(charge, await saveCharge(context, input, charge));
    });
  } catch (error) {
    // Nothing new exists on Asaas yet; the next attempt lists the parcel's charges again.
    if (!progress.creationSent) {
      await releaseShipmentPaymentReservation(context.database, payment.id);
    }
    throw error;
  }
}

function opened(charge: AsaasPayment, checkoutUrl: string): ChargeOpening {
  return { kind: "opened", checkoutUrl, chargeId: charge.id, dueDate: charge.dueDate ?? null };
}

/**
 * A refused creation frees the parcel at once; one whose outcome is unknown keeps it reserved,
 * and the next attempt finds the charge if Asaas did create it.
 */
async function createCharge(
  context: AsaasContext,
  client: AsaasAccountClient,
  input: Parameters<typeof openAsaasCharge>[1],
): Promise<AsaasPayment> {
  try {
    return await client.createCharge({
      customerId: await customerId(client, input.payer),
      payMethod: input.payMethod,
      amountCents: input.payment.amountCents,
      payerFeeCents: input.payment.payerFeeCents,
      dueDate: asaasDueDate(input.now, CHARGE_DUE_IN_DAYS),
      description: input.description,
      externalReference: input.payment.id,
      platformWalletId: context.settings.walletId,
      platformFeeCents: input.payment.platformFeeCents,
      // The reseller pays inside SellBridge; only a subaccount has SellBridge's site to return to.
      successUrl: input.account.ownAccount ? null : input.successUrl,
    });
  } catch (error) {
    if (isAsaasError(error) && !error.outcomeUnknown) {
      await releaseShipmentPaymentReservation(context.database, input.payment.id);
    }
    throw error;
  }
}

/**
 * When a parcel's Asaas charges must stop taking money (the supplier switched, or the order may
 * no longer be paid): a paid charge is recorded and the answer is "paid"; unpaid ones are
 * removed, so none can be paid later.
 */
export async function closeAsaasChargesBeforeSwitch(
  context: AsaasContext,
  input: { account: SupplierPaymentAccount; payment: ShipmentPayment },
): Promise<"paid" | "closed"> {
  const { account, payment } = input;
  return withAsaasAccount(context, account, async (client) => {
    const existing = await client.findCharges(payment.id);
    const paid = chargesWithMoneyTaken(existing);
    for (const charge of paid) {
      await applyAsaasCharge(context, { account, charge });
    }
    if (paid.length > 0) {
      return "paid";
    }
    for (const charge of unpaidCharges(existing)) {
      await client.deleteCharge(charge.id);
    }
    return "closed";
  });
}
