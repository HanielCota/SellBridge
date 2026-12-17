import { STANDARD_ASAAS_FEE_RATES } from "@sellbridge/shared/payer-fee";
import { describe, expect, test } from "vitest";
import { feeRatesFromAsaas } from "./account-fees.ts";
import { asaasAccountFeesSchema } from "./schemas.ts";

/** A sandbox subaccount's answer on 07/12/2026, with the fields SellBridge reads. */
const SANDBOX_ANSWER = {
  payment: {
    pix: {
      fixedFeeValue: 1.99,
      fixedFeeValueWithDiscount: 0.99,
      percentageFee: null,
      discountExpiration: "2027-02-20 00:00:00",
      type: "FIXED",
      monthlyCreditsWithoutFee: 100,
    },
    creditCard: {
      operationValue: 0.49,
      oneInstallmentPercentage: 2.99,
      discountOneInstallmentPercentage: 1.99,
      hasValidDiscount: true,
      discountExpiration: "2027-02-20 00:00:00",
    },
  },
};

const BEFORE_PROMO_ENDS = new Date("2026-12-08T12:00:00Z");
const AFTER_PROMO_ENDS = new Date("2027-02-20T03:00:00Z");

function fees(overrides: { pix?: object; creditCard?: object } = {}) {
  return asaasAccountFeesSchema.parse({
    payment: {
      pix: { ...SANDBOX_ANSWER.payment.pix, ...overrides.pix },
      creditCard: { ...SANDBOX_ANSWER.payment.creditCard, ...overrides.creditCard },
    },
  });
}

describe("feeRatesFromAsaas", () => {
  test("uses the promotional rates while they last", () => {
    const rates = feeRatesFromAsaas(fees(), BEFORE_PROMO_ENDS);

    expect(rates).toEqual({ pixFixedCents: 99, cardRateMillionths: 19_900, cardFixedCents: 49 });
  });

  test("goes back to the full Pix fee once the discount ended in Brasília", () => {
    const rates = feeRatesFromAsaas(fees(), AFTER_PROMO_ENDS);

    expect(rates.pixFixedCents).toBe(199);
  });

  test("uses the full card rate when Asaas says the discount is no longer valid", () => {
    const rates = feeRatesFromAsaas(
      fees({ creditCard: { hasValidDiscount: false } }),
      BEFORE_PROMO_ENDS,
    );

    expect(rates.cardRateMillionths).toBe(29_900);
  });

  test("falls back to the standard Pix fee when the fee is not a fixed value", () => {
    const rates = feeRatesFromAsaas(fees({ pix: { type: "PERCENTAGE" } }), BEFORE_PROMO_ENDS);

    expect(rates.pixFixedCents).toBe(STANDARD_ASAAS_FEE_RATES.pixFixedCents);
  });

  test("ignores a discount whose end date is not a date", () => {
    const rates = feeRatesFromAsaas(
      fees({ pix: { discountExpiration: "20/02/2027" } }),
      BEFORE_PROMO_ENDS,
    );

    expect(rates.pixFixedCents).toBe(199);
  });

  test("falls back to the standard card rates on a rate no account has", () => {
    const rates = feeRatesFromAsaas(
      fees({ creditCard: { hasValidDiscount: false, oneInstallmentPercentage: 25 } }),
      BEFORE_PROMO_ENDS,
    );

    expect(rates.cardRateMillionths).toBe(STANDARD_ASAAS_FEE_RATES.cardRateMillionths);
    expect(rates.cardFixedCents).toBe(STANDARD_ASAAS_FEE_RATES.cardFixedCents);
  });

  test("falls back to the standard Pix fee when Asaas answers a free Pix", () => {
    const rates = feeRatesFromAsaas(
      fees({ pix: { fixedFeeValue: 0, fixedFeeValueWithDiscount: null } }),
      BEFORE_PROMO_ENDS,
    );

    expect(rates.pixFixedCents).toBe(STANDARD_ASAAS_FEE_RATES.pixFixedCents);
  });

  test("falls back to the standard card rates when Asaas answers a card rate of zero", () => {
    const rates = feeRatesFromAsaas(
      fees({ creditCard: { hasValidDiscount: false, oneInstallmentPercentage: 0 } }),
      BEFORE_PROMO_ENDS,
    );

    expect(rates.cardRateMillionths).toBe(STANDARD_ASAAS_FEE_RATES.cardRateMillionths);
    expect(rates.cardFixedCents).toBe(STANDARD_ASAAS_FEE_RATES.cardFixedCents);
  });
});
