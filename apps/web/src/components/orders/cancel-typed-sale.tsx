import { SETTLED_FULFILLMENT_STATUSES } from "@sellbridge/shared/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { CancelMoneyNote } from "@/components/supplier-payments/cancel-money-note";
import { Button } from "@/components/ui/button";
import { fulfillmentQueryOptions } from "@/features/fulfillment/fulfillment.queries";
import { cancelManualSaleFn } from "@/features/manual-sales/manual-sale.functions";
import { typedSaleConsequences } from "@/features/manual-sales/typed-sale-consequences";
import { errorMessage } from "@/lib/errors";

function useCancelTypedSale(orderId: string, onCancelled: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => cancelManualSaleFn({ data: { orderId } }),
    onSuccess: async () => {
      toast.success("Venda cancelada");
      onCancelled();
      // The sale leaves the lists, the money, the stock and the plan's count alike.
      await queryClient.invalidateQueries();
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

/** Undoes a sale typed by mistake; a sale the store brought is cancelled on the marketplace. */
export function CancelTypedSale({
  orderId,
  marketplace,
}: {
  orderId: string;
  marketplace: string;
}) {
  const [open, setOpen] = useState(false);
  const mutation = useCancelTypedSale(orderId, () => setOpen(false));
  const fulfillment = useQuery(fulfillmentQueryOptions(orderId));
  const parcels = (fulfillment.data?.shipments ?? []).filter(
    (parcel) => !SETTLED_FULFILLMENT_STATUSES.includes(parcel.status),
  );
  const supplierParcels = parcels.filter((parcel) => parcel.catalogKind === "supplier");
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Cancelar venda
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Cancelar esta venda?"
        description="Use quando a venda foi registrada à mão por engano ou duas vezes."
        confirmLabel="Cancelar venda"
        pendingLabel="Cancelando…"
        cancelLabel="Voltar"
        destructive
        isPending={mutation.isPending}
        onConfirm={() => mutation.mutate()}
      >
        <ul className="list-disc space-y-1.5 pl-5 text-sm">
          {typedSaleConsequences({
            marketplace,
            supplierNames: supplierParcels.map((parcel) => parcel.supplierName),
          }).map((consequence) => (
            <li key={consequence}>{consequence}</li>
          ))}
        </ul>
        {supplierParcels.map((parcel) => (
          <CancelMoneyNote
            key={parcel.id}
            shipmentId={parcel.id}
            parcelStatus={parcel.status}
            wholeSale
          />
        ))}
      </ConfirmDialog>
    </>
  );
}
