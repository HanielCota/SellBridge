import type { Database } from "@sellbridge/database";
import {
  closeShipmentCheckout,
  findSupplierPaymentAccount,
  listHeldPayments,
  listOpenCheckoutsOnUnpayableOrders,
  listShipmentPaymentsToReconcile,
  markShipmentPaymentChecked,
  type HeldPayment,
  type ShipmentPayment,
  type SupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import {
  AsaasAccountUnavailableError,
  closeAsaasChargesBeforeSwitch,
  isAsaasError,
  reconcileAsaasParcel,
  reportHeldWithoutAccount,
  reportRefundAwaitingAuthorization,
  settleHeldPayment,
  syncAsaasCharge,
  type AsaasContext,
  type HeldMoneyOutcome,
  type AsaasSettings,
} from "@sellbridge/payments/asaas";
import { logger } from "@sellbridge/shared/logger";
import { formatCents } from "@sellbridge/shared/money";
import type { TokenCipher } from "@sellbridge/shared/token-cipher";
import { type PaymentDeferrals, trackPaymentDeferrals } from "./payment-deferrals.ts";
import { RECHECK_UNPAID_FOR_IN_MS, SUPPLIER_PAYMENT_BATCH } from "./supplier-payments.ts";

export interface AsaasPaymentDependencies {
  readonly database: Database;
  readonly cipher: TokenCipher;
  /** Null while protected payments are off: the job then does nothing. */
  readonly settings: AsaasSettings | null;
  readonly now?: () => Date;
}

export interface AsaasPaymentRound {
  checked: number;
  /** Unpaid parcels whose order may no longer be paid, their open charges closed. */
  checkoutsClosed: number;
  held: number;
  released: number;
  refundsRequested: number;
}

function accountLoader(database: Database) {
  const accounts = new Map<string, Promise<SupplierPaymentAccount | null>>();
  return async (supplierId: string): Promise<SupplierPaymentAccount | null> => {
    const cached = accounts.get(supplierId);
    if (cached !== undefined) {
      return cached;
    }
    const loading = findSupplierPaymentAccount(database, { supplierId, provider: "asaas" });
    accounts.set(supplierId, loading);
    return loading;
  };
}

type LoadAccount = ReturnType<typeof accountLoader>;

/** Asaas unreachable or the account's key refused: this payment waits for the next round. */
function isDeferrable(error: unknown): boolean {
  return isAsaasError(error) || error instanceof AsaasAccountUnavailableError;
}

/**
 * Something other than Asaas failed on one payment (a reading SellBridge cannot use, a database
 * hiccup): the team sees it and the round goes on with the other payments.
 */
function reportCheckFailed(payment: ShipmentPayment, error: unknown): void {
  logger.error("asaas.payment_check_failed", {
    reason: `Não foi possível conferir no Asaas o pagamento de ${formatCents(payment.amountCents)} ao fornecedor. As outras cobranças seguem normalmente; esta é tentada de novo na próxima rodada.`,
    problemKey: payment.id,
    shipmentPaymentId: payment.id,
    shipmentId: payment.shipmentId,
    supplierId: payment.supplierId,
    // The name only: a failed query error carries its parameters.
    errorName: error instanceof Error ? error.name : typeof error,
  });
}

async function reconcileOne(
  context: AsaasContext,
  input: {
    payment: ShipmentPayment;
    loadAccount: LoadAccount;
    now: Date;
    deferrals: PaymentDeferrals;
  },
): Promise<void> {
  // Marked first: a payment that keeps failing still gives way to the others next round.
  await markShipmentPaymentChecked(context.database, {
    paymentId: input.payment.id,
    now: input.now,
  });
  const account = await input.loadAccount(input.payment.supplierId);
  if (account?.status !== "connected") {
    return;
  }
  try {
    await reconcileAsaasParcel(context, { account, payment: input.payment });
  } catch (error) {
    if (!isDeferrable(error)) {
      reportCheckFailed(input.payment, error);
      return;
    }
    await input.deferrals.deferred("asaas.reconcile_deferred", input.payment.id, error);
    return;
  }
  await input.deferrals.reached(input.payment.id);
}

/**
 * The order behind an unpaid parcel may no longer be paid (back to pending, cancelled or
 * returned): its open charges go, so the reseller cannot pay them; one already paid is recorded
 * and follows the rules for held money.
 */
async function closeOne(
  context: AsaasContext,
  input: {
    payment: ShipmentPayment;
    loadAccount: LoadAccount;
    now: Date;
    deferrals: PaymentDeferrals;
  },
): Promise<boolean> {
  const { payment } = input;
  await markShipmentPaymentChecked(context.database, { paymentId: payment.id, now: input.now });
  const account = await input.loadAccount(payment.supplierId);
  if (account?.status !== "connected" || payment.preferenceId === null) {
    return false;
  }
  try {
    const outcome = await closeAsaasChargesBeforeSwitch(context, { account, payment });
    if (outcome === "closed") {
      await closeShipmentCheckout(context.database, {
        paymentId: payment.id,
        preferenceId: payment.preferenceId,
      });
    }
  } catch (error) {
    if (!isDeferrable(error)) {
      reportCheckFailed(payment, error);
      return false;
    }
    await input.deferrals.deferred("asaas.close_deferred", payment.id, error);
    return false;
  }
  await input.deferrals.reached(payment.id);
  return true;
}

interface FreshHeld {
  readonly held: HeldPayment;
  readonly refundInProgress: boolean;
  readonly refundAwaitingAuthorizationCents: number | null;
}

/**
 * The held payment as Asaas reports it now: status, guarantee and refunds read back first, and
 * whether Asaas is already giving the money back or keeps a refund until someone authorizes it.
 */
async function freshHeld(
  context: AsaasContext,
  input: { held: HeldPayment; account: SupplierPaymentAccount },
): Promise<FreshHeld> {
  const unread: FreshHeld = {
    held: input.held,
    refundInProgress: false,
    refundAwaitingAuthorizationCents: null,
  };
  const chargeId = input.held.payment.providerPaymentId;
  if (chargeId === null) {
    return unread;
  }
  const result = await syncAsaasCharge(context, { account: input.account, chargeId });
  if (result.kind !== "applied") {
    return unread;
  }
  return {
    held: { ...input.held, payment: result.payment },
    refundInProgress: result.charge.refundInProgress,
    refundAwaitingAuthorizationCents: result.charge.refundAwaitingAuthorizationCents,
  };
}

async function settleOne(
  context: AsaasContext,
  input: { held: HeldPayment; loadAccount: LoadAccount; now: Date; deferrals: PaymentDeferrals },
): Promise<HeldMoneyOutcome["kind"] | null> {
  const { payment } = input.held;
  await markShipmentPaymentChecked(context.database, { paymentId: payment.id, now: input.now });
  const account = await input.loadAccount(payment.supplierId);
  if (account?.status !== "connected") {
    reportHeldWithoutAccount(input.held, input.now);
    return null;
  }
  try {
    const { held, refundInProgress, refundAwaitingAuthorizationCents } = await freshHeld(context, {
      held: input.held,
      account,
    });
    if (refundAwaitingAuthorizationCents !== null) {
      reportRefundAwaitingAuthorization(held, {
        amountCents: refundAwaitingAuthorizationCents,
        now: input.now,
      });
    }
    // A second refund request while Asaas is still refunding would be refused and read as failed.
    const settles =
      (held.payment.status === "approved" || held.payment.status === "charged_back") &&
      !refundInProgress;
    const outcome = settles
      ? await settleHeldPayment(context, { account, held, now: input.now })
      : null;
    // Only once the release or refund went through too: a read that answers while the release
    // keeps failing must not reset how long the payment has been waiting.
    await input.deferrals.reached(payment.id);
    return outcome?.kind ?? null;
  } catch (error) {
    if (!isDeferrable(error)) {
      reportCheckFailed(payment, error);
      return null;
    }
    await input.deferrals.deferred("asaas.settle_deferred", payment.id, error);
    return null;
  }
}

/**
 * Every few minutes: closes the open Asaas charges of orders that may no longer be paid, reads
 * back the open charges a notice may have missed, then applies the
 * release rule to the money still held: release seven days after delivery, refund when the parcel
 * was cancelled or came back, and the team warned of what no rule decides.
 */
export function createAsaasPaymentProcessor(dependencies: AsaasPaymentDependencies) {
  return async function processAsaasPayments(): Promise<AsaasPaymentRound> {
    const { settings } = dependencies;
    if (settings === null) {
      return { checked: 0, checkoutsClosed: 0, held: 0, released: 0, refundsRequested: 0 };
    }
    const context = { database: dependencies.database, cipher: dependencies.cipher, settings };
    const now = dependencies.now?.() ?? new Date();
    const loadAccount = accountLoader(dependencies.database);
    const deferrals = trackPaymentDeferrals(context.database, { provider: "asaas", now });
    const unpayable = await listOpenCheckoutsOnUnpayableOrders(context.database, {
      provider: "asaas",
      limit: SUPPLIER_PAYMENT_BATCH,
    });
    let checkoutsClosed = 0;
    for (const payment of unpayable) {
      if (await closeOne(context, { payment, loadAccount, now, deferrals })) {
        checkoutsClosed += 1;
      }
    }
    const open = await listShipmentPaymentsToReconcile(context.database, {
      provider: "asaas",
      now,
      recheckForInMs: RECHECK_UNPAID_FOR_IN_MS,
      limit: SUPPLIER_PAYMENT_BATCH,
    });
    // One at a time: each supplier account has its own limits at Asaas.
    for (const payment of open) {
      await reconcileOne(context, { payment, loadAccount, now, deferrals });
    }
    const held = await listHeldPayments(context.database, { limit: SUPPLIER_PAYMENT_BATCH });
    const outcomes: (HeldMoneyOutcome["kind"] | null)[] = [];
    for (const item of held) {
      outcomes.push(await settleOne(context, { held: item, loadAccount, now, deferrals }));
    }
    deferrals.report();
    const round: AsaasPaymentRound = {
      checked: open.length,
      checkoutsClosed,
      held: held.length,
      released: outcomes.filter((kind) => kind === "released").length,
      refundsRequested: outcomes.filter((kind) => kind === "refund_requested").length,
    };
    if (round.checked + round.checkoutsClosed + round.held > 0) {
      logger.info("asaas.supplier_payments_round", { ...round });
    }
    return round;
  };
}
