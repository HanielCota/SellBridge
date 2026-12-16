import { describe, expect, it } from "vitest";
import { itemsWithParcelFee, parcelsPayerFeeCents } from "./reseller-order-fee";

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

describe("order lines with their parcel's payment fee", () => {
  it("spreads the parcel's fee over its lines so they add up to the charge", () => {
    const items = [
      { supplierId: "supplier-1", unitCostCents: 1000, quantity: 1 },
      { supplierId: "supplier-1", unitCostCents: 2000, quantity: 1 },
    ];
    const parcels = [{ supplierId: "supplier-1", costCents: 3000, paidFeeCents: 300 }];

    const priced = itemsWithParcelFee(items, parcels, promotionalPrice);

    expect(priced.map((item) => item.unitCostCents)).toEqual([1100, 2200]);
  });

  it("asks the fee once per parcel, not once per unit", () => {
    const items = [{ supplierId: "supplier-1", unitCostCents: 1000, quantity: 3 }];
    const parcels = [{ supplierId: "supplier-1", costCents: 3000, paidFeeCents: null }];

    const [line] = itemsWithParcelFee(items, parcels, promotionalPrice);

    expect(line?.unitCostCents).toBe(1055);
  });

  it("keeps the cost of a line with no supplier parcel", () => {
    const items = [{ supplierId: "own-stock", unitCostCents: 1000, quantity: 2 }];

    expect(itemsWithParcelFee(items, [], promotionalPrice)).toEqual(items);
  });
});
