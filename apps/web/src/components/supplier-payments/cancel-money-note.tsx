import { Wallet2Icon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import {
  cancelMoneyNote,
  cancelReforwardSentence,
} from "@/features/supplier-payments/cancel-money-note";
import { resellerSupplierPaymentQueryOptions } from "@/features/supplier-payments/supplier-payments.queries";

/**
 * In the reseller's cancel dialog: what happens to the money already paid to the supplier, and
 * whether the parcel can be re-forwarded afterwards (never, when the whole sale is cancelled).
 */
export function CancelMoneyNote({
  shipmentId,
  parcelStatus,
  wholeSale = false,
}: {
  shipmentId: string;
  parcelStatus: FulfillmentStatus;
  wholeSale?: boolean;
}) {
  const query = useQuery(resellerSupplierPaymentQueryOptions(shipmentId));
  if (query.data === undefined) {
    return null;
  }
  const note = cancelMoneyNote({
    badge: query.data.badge,
    amountCents: query.data.amountCents,
    paymentMethod: query.data.paymentMethod,
    provider: query.data.provider,
    parcelStatus,
  });
  const reforward = cancelReforwardSentence(query.data.badge);
  return (
    <>
      {note === null ? null : (
        <p className="flex items-start gap-2 rounded-xl bg-muted px-3 py-2 text-sm">
          <Icon icon={Wallet2Icon} aria-hidden="true" className="mt-0.5 size-4 flex-none" />
          <span>
            <strong className="font-medium">O que acontece com o dinheiro: </strong>
            {note}
          </span>
        </p>
      )}
      {wholeSale ? null : <p className="text-sm text-muted-foreground">{reforward}</p>}
    </>
  );
}
