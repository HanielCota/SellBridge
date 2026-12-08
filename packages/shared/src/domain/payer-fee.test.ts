import { describe, expect, test } from "vitest";
import {
  asaasChargeFeeCents,
  InvalidPayerFeeError,
  payerFeeCents,
  STANDARD_ASAAS_FEE_RATES,
  type PaymentFeeRates,
} from "./payer-fee.ts";

/** The sandbox subaccounts' rates on 07/12/2026 (promotional until 02/2027). */
const PROMO_RATES: PaymentFeeRates = {
  pixFixedCents: 99,
  cardRateMillionths: 19_900,
  cardFixedCents: 49,
};

function supplierKeepsCents(
  amountCents: number,
  method: "PIX" | "CREDIT_CARD",
  rates: PaymentFeeRates,
) {
  const valueCents = amountCents + payerFeeCents(amountCents, method, rates);
  return valueCents - asaasChargeFeeCents(valueCents, method, rates);
}

describe("payerFeeCents", () => {
  test("adds the fixed Pix fee on top of the products", () => {
    const fee = payerFeeCents(5690, "PIX", PROMO_RATES);

    expect(fee).toBe(99);
  });

  test("matches the card charge the sandbox paid in full on 07/12/2026", () => {
    const fee = payerFeeCents(10_000, "CREDIT_CARD", PROMO_RATES);

    expect(fee).toBe(253);
  });

  test("charges R$ 58,55 by card for a R$ 56,90 product", () => {
    const fee = payerFeeCents(5690, "CREDIT_CARD", PROMO_RATES);

    expect(5690 + fee).toBe(5855);
  });

  test("uses the standard rates when the account has no discount", () => {
    const fee = payerFeeCents(10_000, "CREDIT_CARD", STANDARD_ASAAS_FEE_RATES);

    expect(fee).toBe(358);
  });

  test("leaves the supplier exactly the products for every amount up to R$ 50", () => {
    const shortfalls: number[] = [];

    for (let amountCents = 1; amountCents <= 5000; amountCents += 1) {
      const kept = supplierKeepsCents(amountCents, "CREDIT_CARD", PROMO_RATES);
      if (kept !== amountCents) {
        shortfalls.push(amountCents);
      }
    }

    expect(shortfalls).toEqual([]);
  });

  test("asks the smallest addition that still covers the card fee", () => {
    const amountCents = 12_345;
    const fee = payerFeeCents(amountCents, "CREDIT_CARD", PROMO_RATES);

    const oneCentLess = amountCents + fee - 1;

    expect(oneCentLess - asaasChargeFeeCents(oneCentLess, "CREDIT_CARD", PROMO_RATES)).toBeLessThan(
      amountCents,
    );
  });

  test("adds nothing when the account has no fee", () => {
    const free = { pixFixedCents: 0, cardRateMillionths: 0, cardFixedCents: 0 };

    expect(payerFeeCents(5690, "CREDIT_CARD", free)).toBe(0);
  });

  test.each([0, -1, 10.5, Number.NaN])("throws InvalidPayerFeeError for amount %s", (amount) => {
    expect(() => payerFeeCents(amount, "PIX", PROMO_RATES)).toThrow(InvalidPayerFeeError);
  });

  test("throws InvalidPayerFeeError when the card rate would never be covered", () => {
    const rates = { ...PROMO_RATES, cardRateMillionths: 200_000 };

    expect(() => payerFeeCents(5690, "CREDIT_CARD", rates)).toThrow(InvalidPayerFeeError);
  });

  test("throws InvalidPayerFeeError for a negative fixed fee", () => {
    const rates = { ...PROMO_RATES, pixFixedCents: -1 };

    expect(() => payerFeeCents(5690, "PIX", rates)).toThrow(InvalidPayerFeeError);
  });
});

describe("asaasChargeFeeCents", () => {
  test("cuts the card percentage down to the cent, as Asaas took R$ 1,65 from R$ 58,56", () => {
    const fee = asaasChargeFeeCents(5856, "CREDIT_CARD", PROMO_RATES);

    expect(fee).toBe(165);
  });
});
