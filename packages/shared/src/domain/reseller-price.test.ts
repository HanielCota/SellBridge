import { describe, expect, test } from "vitest";
import {
  asaasChargeFeeCents,
  InvalidPayerFeeError,
  NO_PAYER_FEE_RATES,
  resellerPayAmounts,
  resellerPriceCents,
  STANDARD_ASAAS_FEE_RATES,
  type PaymentFeeRates,
} from "./payer-fee.ts";

const PROMO_RATES: PaymentFeeRates = {
  pixFixedCents: 99,
  cardRateMillionths: 19_900,
  cardFixedCents: 49,
};

describe("resellerPayAmounts", () => {
  test("asks the same amount by Pix and card on a low price", () => {
    const amounts = resellerPayAmounts(1000, STANDARD_ASAAS_FEE_RATES);

    expect(amounts).toEqual({ PIX: 1199, CREDIT_CARD: 1199 });
  });

  test("asks R$ 29,85 by both methods for R$ 27,86 in products", () => {
    const amounts = resellerPayAmounts(2786, STANDARD_ASAAS_FEE_RATES);

    expect(amounts).toEqual({ PIX: 2985, CREDIT_CARD: 2985 });
  });

  test("keeps both methods equal up to the turning point", () => {
    const amounts = resellerPayAmounts(4851, STANDARD_ASAAS_FEE_RATES);

    expect(amounts).toEqual({ PIX: 5050, CREDIT_CARD: 5050 });
  });

  test("makes card dearer than Pix past the turning point", () => {
    const amounts = resellerPayAmounts(4852, STANDARD_ASAAS_FEE_RATES);

    expect(amounts).toEqual({ PIX: 5051, CREDIT_CARD: 5052 });
  });

  test("asks Pix plus its fixed fee and card with its percentage on a high price", () => {
    const amounts = resellerPayAmounts(20_000, STANDARD_ASAAS_FEE_RATES);

    expect(amounts).toEqual({ PIX: 20_199, CREDIT_CARD: 20_666 });
  });

  test("follows the supplier account's own rates", () => {
    const amounts = resellerPayAmounts(5000, PROMO_RATES);

    expect(amounts).toEqual({ PIX: 5099, CREDIT_CARD: 5151 });
  });

  test("adds nothing when the supplier pays the fee", () => {
    const amounts = resellerPayAmounts(5000, NO_PAYER_FEE_RATES);

    expect(amounts).toEqual({ PIX: 5000, CREDIT_CARD: 5000 });
  });

  test("gives zero for no products", () => {
    const amounts = resellerPayAmounts(0, STANDARD_ASAAS_FEE_RATES);

    expect(amounts).toEqual({ PIX: 0, CREDIT_CARD: 0 });
  });

  test("throws InvalidPayerFeeError for a negative amount", () => {
    expect(() => resellerPayAmounts(-1, STANDARD_ASAAS_FEE_RATES)).toThrow(InvalidPayerFeeError);
  });

  test("throws InvalidPayerFeeError for an amount in fractions of a cent", () => {
    expect(() => resellerPayAmounts(10.5, STANDARD_ASAAS_FEE_RATES)).toThrow(InvalidPayerFeeError);
  });

  test("never lets Pix cost more than card and always leaves the supplier the whole price", () => {
    const failures: number[] = [];

    for (let amountCents = 1; amountCents <= 200_000; amountCents += 7) {
      for (const rates of [STANDARD_ASAAS_FEE_RATES, PROMO_RATES]) {
        const amounts = resellerPayAmounts(amountCents, rates);
        const pixKept = amounts.PIX - asaasChargeFeeCents(amounts.PIX, "PIX", rates);
        const cardKept =
          amounts.CREDIT_CARD - asaasChargeFeeCents(amounts.CREDIT_CARD, "CREDIT_CARD", rates);
        const wholeCents =
          Number.isSafeInteger(amounts.PIX) && Number.isSafeInteger(amounts.CREDIT_CARD);
        if (
          amounts.PIX > amounts.CREDIT_CARD ||
          pixKept < amountCents ||
          cardKept < amountCents ||
          !wholeCents
        ) {
          failures.push(amountCents);
        }
      }
    }

    expect(failures).toEqual([]);
  });
});

describe("resellerPriceCents", () => {
  test("shows the card amount, the larger one", () => {
    const price = resellerPriceCents(20_000, STANDARD_ASAAS_FEE_RATES);

    expect(price).toBe(20_666);
  });

  test("shows the Pix amount where both are equal", () => {
    const price = resellerPriceCents(1000, STANDARD_ASAAS_FEE_RATES);

    expect(price).toBe(1199);
  });
});
