import type { OrderSupplierParcel } from "@sellbridge/database/repositories";

/**
 * The payment fee an order's supplier parcels carry: the charged one once a parcel is paid, else
 * what the payment would ask now (`priceOf`, the reseller's price of the parcel's cost).
 */
export function parcelsPayerFeeCents(
  parcels: readonly OrderSupplierParcel[],
  priceOf: (supplierId: string, costCents: number) => number,
): number {
  let total = 0;
  for (const parcel of parcels) {
    total += parcel.paidFeeCents ?? priceOf(parcel.supplierId, parcel.costCents) - parcel.costCents;
  }
  return total;
}
