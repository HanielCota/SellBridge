import type { SupplierPayMethod } from "./shipment-payments.ts";

/**
 * The payment fee the reseller pays on top of the products' price (Guilherme, 08/12/2026: the
 * supplier only loses SellBridge's 4%). Asaas takes its fee from the supplier's account, so the
 * charge asks for the products plus enough to cover that fee.
 */

/** An Asaas account's fees for one-off payments, as `GET /v3/myAccount/fees` gives them. */
export interface PaymentFeeRates {
  /** Fixed fee per Pix received, in cents. */
  readonly pixFixedCents: number;
  /** Rate on a card payment in full, in millionths of the value (1,99% = 19_900). */
  readonly cardRateMillionths: number;
  /** Fixed part of a card payment, in cents. */
  readonly cardFixedCents: number;
}

/** Asaas's published standard prices (asaas.com/precos-e-taxas, checked 23/11/2026). */
export const STANDARD_ASAAS_FEE_RATES: PaymentFeeRates = {
  pixFixedCents: 199,
  cardRateMillionths: 29_900,
  cardFixedCents: 49,
};

const MILLIONTHS_PER_WHOLE = 1_000_000;
/** A rate at or above this would never let the charge cover the fee. */
const MAX_CARD_RATE_MILLIONTHS = 200_000;

export class InvalidPayerFeeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPayerFeeError";
  }
}

function assertRates(rates: PaymentFeeRates): void {
  const cents = [rates.pixFixedCents, rates.cardFixedCents];
  if (cents.some((value) => !Number.isSafeInteger(value) || value < 0)) {
    throw new InvalidPayerFeeError(`Fixed fees must be non-negative cents: ${cents.join(", ")}`);
  }
  const rate = rates.cardRateMillionths;
  if (!Number.isSafeInteger(rate) || rate < 0 || rate >= MAX_CARD_RATE_MILLIONTHS) {
    throw new InvalidPayerFeeError(`Card rate out of range: ${rate}`);
  }
}

/**
 * The fee Asaas takes from a charge of this value, in cents; the card's percentage is cut
 * down to the cent, as Asaas did in the sandbox (R$ 58,56 at 1,99% + 0,49 took 1,65, 08/12/2026).
 */
export function asaasChargeFeeCents(
  valueCents: number,
  method: SupplierPayMethod,
  rates: PaymentFeeRates,
): number {
  if (method === "PIX") {
    return rates.pixFixedCents;
  }
  return (
    Math.floor((valueCents * rates.cardRateMillionths) / MILLIONTHS_PER_WHOLE) +
    rates.cardFixedCents
  );
}

/**
 * What the reseller pays on top of the products so the supplier's account keeps the whole
 * products' price after the Asaas fee: the smallest whole-cent addition that covers it.
 *
 * @param amountCents - The products' price, in cents. A positive integer.
 * @returns The fee added to the charge, in cents.
 * @throws {InvalidPayerFeeError} When the amount or a rate is out of range.
 *
 * @example
 * payerFeeCents(5690, "CREDIT_CARD", { pixFixedCents: 99, cardRateMillionths: 19_900, cardFixedCents: 49 }); // 165
 */
export function payerFeeCents(
  amountCents: number,
  method: SupplierPayMethod,
  rates: PaymentFeeRates,
): number {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new InvalidPayerFeeError(`Products amount must be positive cents: ${amountCents}`);
  }
  assertRates(rates);
  if (method === "PIX") {
    return rates.pixFixedCents;
  }
  // Closed form first, then the exact rounding decides: a step down or two at most.
  const remaining = MILLIONTHS_PER_WHOLE - rates.cardRateMillionths;
  let valueCents = Math.ceil(
    ((amountCents + rates.cardFixedCents) * MILLIONTHS_PER_WHOLE) / remaining,
  );
  const covers = (value: number) =>
    value - asaasChargeFeeCents(value, method, rates) >= amountCents;
  while (valueCents > amountCents && covers(valueCents - 1)) {
    valueCents -= 1;
  }
  while (!covers(valueCents)) {
    valueCents += 1;
  }
  return valueCents - amountCents;
}
