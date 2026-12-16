import type { SupplierPaymentAccount } from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import { STANDARD_ASAAS_FEE_RATES, type PaymentFeeRates } from "@sellbridge/shared/payer-fee";
import { withAsaasAccount } from "./account-access.ts";
import type { AsaasContext } from "./context.ts";
import { centsFromAsaasValue } from "./money.ts";
import type { AsaasAccountFees } from "./schemas.ts";

const MILLIONTHS_PER_PERCENT = 10_000;
/** A card rate this high is not one Asaas charges: the standard rates are used instead. */
const MAX_CARD_PERCENT = 20;
/** Brasília has had no daylight saving time since 2019. */
const BRASILIA_OFFSET = "-03:00";
const ASAAS_DATE_TIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/;

/** Asaas's "2027-02-20 00:00:00", in Brasília; null when it is missing or not a date. */
function discountEndsAt(text: string | null | undefined): Date | null {
  const match = ASAAS_DATE_TIME.exec(text ?? "");
  if (match === null) {
    return null;
  }
  const endsAt = new Date(`${match[1]}T${match[2]}${BRASILIA_OFFSET}`);
  return Number.isNaN(endsAt.getTime()) ? null : endsAt;
}

function pixFixedCents(pix: AsaasAccountFees["payment"]["pix"], now: Date): number {
  const standard = pix.fixedFeeValue ?? null;
  if (pix.type !== "FIXED" || standard === null) {
    return STANDARD_ASAAS_FEE_RATES.pixFixedCents;
  }
  const discounted = pix.fixedFeeValueWithDiscount ?? null;
  const endsAt = discountEndsAt(pix.discountExpiration);
  const cents =
    discounted !== null && endsAt !== null && now < endsAt
      ? centsFromAsaasValue(discounted)
      : centsFromAsaasValue(standard);
  // A free Pix is not a price Asaas keeps: it would leave the supplier paying the real fee.
  return cents > 0 ? cents : STANDARD_ASAAS_FEE_RATES.pixFixedCents;
}

function cardPercent(card: AsaasAccountFees["payment"]["creditCard"]): number {
  const discounted = card.discountOneInstallmentPercentage ?? null;
  if (card.hasValidDiscount === true && discounted !== null) {
    return discounted;
  }
  return card.oneInstallmentPercentage;
}

/**
 * The rates an account's fee table gives for a payment now: the promotional ones while they last.
 * A Pix fee that is not a fixed value or is zero, or a card rate of zero or out of range, falls
 * back to the standard prices, which cover more than any promotion.
 */
export function feeRatesFromAsaas(fees: AsaasAccountFees, now: Date): PaymentFeeRates {
  const percent = cardPercent(fees.payment.creditCard);
  const card =
    percent > 0 && percent < MAX_CARD_PERCENT
      ? {
          cardRateMillionths: Math.round(percent * MILLIONTHS_PER_PERCENT),
          cardFixedCents: centsFromAsaasValue(fees.payment.creditCard.operationValue),
        }
      : {
          cardRateMillionths: STANDARD_ASAAS_FEE_RATES.cardRateMillionths,
          cardFixedCents: STANDARD_ASAAS_FEE_RATES.cardFixedCents,
        };
  return { pixFixedCents: pixFixedCents(fees.payment.pix, now), ...card };
}

const CACHE_TTL_IN_MS = 15 * 60 * 1000;
/** After Asaas fails, the standard rates are kept this long, so each screen does not wait on it again. */
const FAILURE_CACHE_TTL_IN_MS = 60 * 1000;
const CACHE_MAX_ACCOUNTS = 500;
const cachedRates = new Map<string, { rates: PaymentFeeRates; expiresAt: number }>();

function remember(accountId: string, rates: PaymentFeeRates, expiresAt: number): void {
  if (cachedRates.size >= CACHE_MAX_ACCOUNTS) {
    const oldest = cachedRates.keys().next();
    if (oldest.done !== true) {
      cachedRates.delete(oldest.value);
    }
  }
  cachedRates.set(accountId, { rates, expiresAt });
}

/**
 * The supplier account's fee rates, read from Asaas and kept for 15 minutes. When Asaas does not
 * answer, the standard prices for a minute: the reseller then pays a little more, never the supplier.
 */
export async function payerFeeRatesOf(
  context: AsaasContext,
  account: SupplierPaymentAccount,
  now: Date,
): Promise<PaymentFeeRates> {
  const cached = cachedRates.get(account.id);
  if (cached !== undefined && cached.expiresAt > now.getTime()) {
    return cached.rates;
  }
  try {
    const fees = await withAsaasAccount(context, account, async (client) => client.accountFees());
    const rates = feeRatesFromAsaas(fees, now);
    remember(account.id, rates, now.getTime() + CACHE_TTL_IN_MS);
    return rates;
  } catch (error) {
    logger.warn("asaas.account_fees_unavailable", {
      supplierId: account.supplierId,
      reason: error instanceof Error ? error.name : "unknown",
    });
    remember(account.id, STANDARD_ASAAS_FEE_RATES, now.getTime() + FAILURE_CACHE_TTL_IN_MS);
    return STANDARD_ASAAS_FEE_RATES;
  }
}
