import type { FulfillmentStatus } from "@sellbridge/shared/schemas";
import { SUPPLIER_OUT_OF_STOCK_NOTE } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useSupplierShipmentUpdate } from "@/features/supplier-panel/orders/use-order-actions";
import { errorMessage } from "@/lib/errors";

/** The occurrence that clears the mark: any later history entry does, this one says why. */
const BACK_IN_STOCK_NOTE = "O item chegou: o fornecedor tem o item para enviar.";

function noteUpdate(shipmentId: string, status: FulfillmentStatus, note: string) {
  return { shipmentId, status, carrier: "", trackingCode: "", trackingUrl: "", note };
}

/**
 * The supplier's "Sem estoque" mark on a parcel still in its hands: an occurrence with a fixed
 * note, so the reseller reads it on the order and SellBridge holds the accept. Marked, it turns
 * into "O item chegou", which clears it; the toast offers the same undo right away.
 */
export function OutOfStockMark({
  supplierId,
  shipmentId,
  status,
  marked,
}: {
  supplierId: string;
  shipmentId: string;
  status: FulfillmentStatus;
  /** The parcel already carries the mark (its problems list "Sem estoque"). */
  marked: boolean;
}) {
  const update = useSupplierShipmentUpdate(supplierId);
  const [pending, setPending] = useState(false);
  const write = async (note: string) => {
    setPending(true);
    try {
      await update(noteUpdate(shipmentId, status, note));
      return true;
    } catch (error) {
      toast.error(errorMessage(error), { id: "action-error" });
      return false;
    } finally {
      setPending(false);
    }
  };
  const markOut = async () => {
    const saved = await write(SUPPLIER_OUT_OF_STOCK_NOTE);
    if (!saved) return;
    toast.success("Avisamos o revendedor que o item está sem estoque.", {
      action: {
        label: "Desfazer",
        onClick: () => void write(BACK_IN_STOCK_NOTE),
      },
    });
  };
  const markBack = async () => {
    const saved = await write(BACK_IN_STOCK_NOTE);
    if (saved) toast.success("Avisamos o revendedor que o item chegou.");
  };
  if (marked) {
    return (
      <MarkButton
        label="O item chegou"
        hint="Tira o aviso de sem estoque e o pedido segue para a etiqueta."
        pending={pending}
        onClick={markBack}
      />
    );
  }
  return (
    <MarkButton
      label="Sem estoque"
      hint='O revendedor vê o aviso no pedido. Quando o item chegar, toque em "O item chegou".'
      pending={pending}
      onClick={markOut}
    />
  );
}

function MarkButton({
  label,
  hint,
  pending,
  onClick,
}: {
  label: string;
  hint: string;
  pending: boolean;
  onClick: () => Promise<void>;
}) {
  return (
    <div className="space-y-1.5">
      <Button type="button" variant="outline" disabled={pending} onClick={() => void onClick()}>
        {pending ? "Salvando…" : label}
      </Button>
      <p className="text-footnote text-muted-foreground">{hint}</p>
    </div>
  );
}
