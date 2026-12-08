import { formatCents } from "@sellbridge/shared/money";
import { supplierNetForOrder } from "@sellbridge/shared/supplier-net-amount";

const ENDED_SALE_TEXT: Record<string, string> = {
  cancelled: "Nada · venda cancelada",
  returned: "Nada · produto devolvido",
};

/**
 * "Você recebe" in the supplier's order window: the parcel's cost minus SellBridge's 4% while the
 * sale stands (the reseller pays the Asaas fee on top), and nothing once the sale or the parcel
 * was cancelled or came back, since that money goes back to the reseller.
 */
export function receivableText(parcel: {
  status: string;
  orderStatus: string;
  receivableCents: number;
}): string {
  const ended = ENDED_SALE_TEXT[parcel.status] ?? ENDED_SALE_TEXT[parcel.orderStatus];
  if (ended !== undefined) {
    return ended;
  }
  if (parcel.receivableCents === 0) {
    return formatCents(0);
  }
  const { netCents } = supplierNetForOrder(parcel.receivableCents);
  return `${formatCents(netCents)} (vendido por ${formatCents(parcel.receivableCents)}, menos 4%)`;
}
