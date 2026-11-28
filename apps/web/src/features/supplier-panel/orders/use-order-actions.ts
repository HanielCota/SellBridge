import type { SupplierPaymentBadge } from "@sellbridge/shared/shipment-payments";
import {
  FULFILLMENT_LABELS,
  type FulfillmentStatus,
  type LabelFormat,
} from "@sellbridge/shared/schemas";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import {
  acceptSupplierShipmentsFn,
  printSupplierLabelsFn,
  retrySupplierInvoiceFn,
  updateSupplierPanelShipmentFn,
} from "./orders.functions";
import { attentionCountsQueryOptions } from "@/features/navigation/navigation.queries";
import { supplierOrdersKey } from "./orders.queries";

/** One page of the supplier's queue, as the list function returns it. */
export type SupplierOrdersPage = Awaited<
  ReturnType<typeof import("./orders.functions").listSupplierShipmentsFn>
>;
/** A parcel row; the home page's rows come without the payment badge, which only the list shows. */
export type SupplierOrderRow = Omit<SupplierOrdersPage["items"][number], "supplierPayment"> & {
  supplierPayment?: SupplierPaymentBadge;
};

export type ShipmentUpdateInput = Parameters<
  typeof updateSupplierPanelShipmentFn
>[0]["data"]["update"];

/** Refreshes the list, the tab counts and the open panel after any write. */
function useRefreshOrders(supplierId: string) {
  const client = useQueryClient();
  return async () =>
    await Promise.all([
      client.invalidateQueries({ queryKey: supplierOrdersKey(supplierId) }),
      client.invalidateQueries({ queryKey: ["supplier-panel", supplierId] }),
      client.invalidateQueries({ queryKey: attentionCountsQueryOptions().queryKey }),
    ]);
}

/** A step or occurrence from the shipment panel, as the supplier. */
export function useSupplierShipmentUpdate(supplierId: string) {
  const refresh = useRefreshOrders(supplierId);
  return async (update: ShipmentUpdateInput) => {
    await updateSupplierPanelShipmentFn({ data: { supplierId, update } });
    await refresh();
  };
}

/** The row's one-click step (accept, start picking, mark ready); shipping opens the panel. */
export function useAdvanceShipment(supplierId: string) {
  const refresh = useRefreshOrders(supplierId);
  return useMutation({
    mutationFn: async (input: { shipmentId: string; status: FulfillmentStatus }) => {
      const update = {
        shipmentId: input.shipmentId,
        status: input.status,
        carrier: "",
        trackingCode: "",
        trackingUrl: "",
        note: "",
      };
      await updateSupplierPanelShipmentFn({ data: { supplierId, update } });
      return input;
    },
    onSuccess: async (input) => {
      toast.success(`Pedido em "${FULFILLMENT_LABELS[input.status]}"`);
      await refresh();
    },
    onError: async (error) => {
      toast.error(errorMessage(error), { id: "action-error" });
      await refresh();
    },
  });
}

/** Accepts several parcels; the report says which went through and why the others did not. */
export function useBatchAccept(supplierId: string) {
  const refresh = useRefreshOrders(supplierId);
  return useMutation({
    mutationFn: async (shipmentIds: string[]) =>
      await acceptSupplierShipmentsFn({ data: { supplierId, shipmentIds } }),
    onSettled: async () => await refresh(),
  });
}

/** Emits the marketplace labels of several parcels, one file per reseller store. */
export function useBatchLabels(supplierId: string) {
  const refresh = useRefreshOrders(supplierId);
  return useMutation({
    mutationFn: async (input: { shipmentIds: string[]; format: LabelFormat }) =>
      await printSupplierLabelsFn({ data: { supplierId, ...input } }),
    onSettled: async () => await refresh(),
  });
}

/** "Tentar de novo" on a stopped NF-e: the job takes it up within a couple of minutes. */
export function useRetrySupplierInvoice(supplierId: string) {
  const refresh = useRefreshOrders(supplierId);
  return useMutation({
    mutationFn: async (shipmentId: string) =>
      await retrySupplierInvoiceFn({ data: { supplierId, shipmentId } }),
    onSuccess: async () => {
      toast.success("Nota na fila de novo. Em até 2 minutos ela vai para o Bling.");
      await refresh();
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}
