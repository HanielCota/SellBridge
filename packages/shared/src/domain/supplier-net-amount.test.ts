import { describe, expect, test } from "vitest";
import {
  asaasFeeEstimateCents,
  InvalidSupplierAmountError,
  supplierNetForOrder,
} from "./supplier-net-amount.ts";

describe("supplierNetForOrder", () => {
  test("takes only SellBridge's 4% from a R$ 100,00 order", () => {
    const split = supplierNetForOrder(10_000);

    expect(split).toEqual({ soldCents: 10_000, platformFeeCents: 400, netCents: 9600 });
  });

  test("leaves R$ 54,62 from a R$ 56,90 product", () => {
    const split = supplierNetForOrder(5690);

    expect(split.netCents).toBe(5462);
  });

  test("takes 4% of a month's total at once", () => {
    const split = supplierNetForOrder(177_261);

    expect(split.platformFeeCents).toBe(7_090);
    expect(split.netCents).toBe(170_171);
  });

  test("gives zero everywhere when nothing was sold", () => {
    const split = supplierNetForOrder(0);

    expect(split).toEqual({ soldCents: 0, platformFeeCents: 0, netCents: 0 });
  });

  test("throws InvalidSupplierAmountError on a negative price", () => {
    expect(() => supplierNetForOrder(-1)).toThrow(InvalidSupplierAmountError);
  });

  test("throws InvalidSupplierAmountError on a price that is not whole cents", () => {
    expect(() => supplierNetForOrder(10.5)).toThrow(InvalidSupplierAmountError);
  });

  test("throws InvalidSupplierAmountError on a price that is not finite", () => {
    expect(() => supplierNetForOrder(Number.NaN)).toThrow(InvalidSupplierAmountError);
  });
});

describe("asaasFeeEstimateCents", () => {
  test("estimates the standard Pix fee", () => {
    expect(asaasFeeEstimateCents(10_000, "PIX")).toBe(199);
  });

  test("estimates 2,99% plus R$ 0,49 on a card payment", () => {
    expect(asaasFeeEstimateCents(10_000, "CREDIT_CARD")).toBe(348);
  });
});
