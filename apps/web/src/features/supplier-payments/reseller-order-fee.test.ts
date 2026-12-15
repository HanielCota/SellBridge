import { describe, expect, it } from "vitest";
import { parcelsPayerFeeCents } from "./reseller-order-fee";

/** Stands for a supplier's own rates: R$ 1,65 on top of the parcel. */
function promotionalPrice(_supplierId: string, costCents: number): number {
  return costCents + 165;
}

describe("payment fee of an order's parcels", () => {
  it("asks an unpaid parcel the fee its supplier's rates give, as the payment card does", () => {
    const parcels = [{ supplierId: "supplier-1", costCents: 5690, paidFeeCents: null }];

    expect(parcelsPayerFeeCents(parcels, promotionalPrice)).toBe(165);
  });

  it("keeps the fee a paid parcel was charged, whatever the rates say now", () => {
    const parcels = [
      { supplierId: "supplier-1", costCents: 5690, paidFeeCents: 199 },
      { supplierId: "supplier-2", costCents: 1000, paidFeeCents: null },
    ];

    expect(parcelsPayerFeeCents(parcels, promotionalPrice)).toBe(199 + 165);
  });

  it("is zero for an order with no supplier parcel", () => {
    expect(parcelsPayerFeeCents([], promotionalPrice)).toBe(0);
  });
});
