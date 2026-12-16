import type { OrderSupplierParcel } from "@sellbridge/database/repositories";

type ResellerPriceOf = (supplierId: string, costCents: number) => number;

/** The charged fee once the parcel is paid, else what the payment would ask now. */
function parcelFeeCents(parcel: OrderSupplierParcel, priceOf: ResellerPriceOf): number {
  return parcel.paidFeeCents ?? priceOf(parcel.supplierId, parcel.costCents) - parcel.costCents;
}

/**
 * The payment fee an order's supplier parcels carry: the charged one once a parcel is paid, else
 * what the payment would ask now (`priceOf`, the reseller's price of the parcel's cost).
 */
export function parcelsPayerFeeCents(
  parcels: readonly OrderSupplierParcel[],
  priceOf: ResellerPriceOf,
): number {
  let total = 0;
  for (const parcel of parcels) {
    total += parcelFeeCents(parcel, priceOf);
  }
  return total;
}

/**
 * Each line's unit cost with its share of its parcel's fee, by the line's cost: the payment asks
 * the fee once per parcel, so the lines add up to it (to half a cent per unit). A line with no
 * parcel here, the store's own stock, keeps its cost.
 */
export function itemsWithParcelFee<
  Item extends { supplierId: string | null; unitCostCents: number },
>(
  items: readonly Item[],
  parcels: readonly OrderSupplierParcel[],
  priceOf: ResellerPriceOf,
): Item[] {
  const parcelBySupplier = new Map(parcels.map((parcel) => [parcel.supplierId, parcel]));
  return items.map((item) => {
    const parcel = item.supplierId === null ? undefined : parcelBySupplier.get(item.supplierId);
    if (parcel === undefined || parcel.costCents <= 0) {
      return item;
    }
    const share = (parcelFeeCents(parcel, priceOf) * item.unitCostCents) / parcel.costCents;
    return { ...item, unitCostCents: item.unitCostCents + Math.round(share) };
  });
}
