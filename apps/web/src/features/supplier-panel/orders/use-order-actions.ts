import type { SupplierPaymentBadge } from "@sellbridge/shared/shipment-payments";
import {
  FULFILLMENT_LABELS,
  type FulfillmentStatus,
  type LabelFormat,
} from "@sellbridge/shared/schemas";
import type { PublishBatchCounts } from "@sellbridge/shared/publish-progress";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import {
  acceptSupplierShipmentsFn,
  markSupplierParcelOutOfStockFn,
  printSupplierLabelsFn,
  retrySupplierInvoiceFn,
  dispatchSupplierShipmentFromMarketplaceFn,
  undoSupplierParcelOutOfStockFn,
  updateSupplierPanelShipmentFn,
} from "./orders.functions";
import { attentionCountsQueryOptions } from "@/features/navigation/navigation.queries";
import { supplierOrdersKey } from "./orders.queries";
import { printLabelsInChunks } from "./label-print-files";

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

/** Ships a parcel on the marketplace label with no code in the form: the server reads it. */
export function useMarketplaceDispatch(supplierId: string, shipmentId: string) {
  const refresh = useRefreshOrders(supplierId);
  return async (input: { carrier: string; note: string }) => {
    await dispatchSupplierShipmentFromMarketplaceFn({
      data: { supplierId, shipmentId, ...input },
    });
    await refresh();
  };
}

/** The products the "Sem estoque" mark changed, as the undo sends them back. */
export type StockMarkChanges = Awaited<ReturnType<typeof markSupplierParcelOutOfStockFn>>;

/** The supplier's "Sem estoque" and its undo: the parcel's mark and the products' counts. */
export function useOutOfStockMark(supplierId: string) {
  const refresh = useRefreshOrders(supplierId);
  return {
    mark: async (input: {
      shipmentId: string;
      status: FulfillmentStatus;
      items: { orderItemId: string; unitsLeft: number }[];
    }) => {
      const changes = await markSupplierParcelOutOfStockFn({ data: { supplierId, ...input } });
      await refresh();
      return changes;
    },
    undo: async (input: {
      shipmentId: string;
      status: FulfillmentStatus;
      changes: StockMarkChanges;
    }) => {
      const products = input.changes.map((change) => ({
        productId: change.productId,
        previousStock: change.previousStock,
        newStock: change.newStock,
      }));
      await undoSupplierParcelOutOfStockFn({
        data: { supplierId, shipmentId: input.shipmentId, status: input.status, products },
      });
      await refresh();
    },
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

export interface LabelPrintInput {
  shipmentIds: readonly string[];
  format: LabelFormat;
  /** Ask Shopee for new documents over the ones it left processing. */
  renewDocument: boolean;
}

/**
 * Emits the marketplace labels of any number of parcels, a few per server call so each call
 * stays short and `progress` moves; the answers come back as one report.
 */
export function useBatchLabels(supplierId: string) {
  const refresh = useRefreshOrders(supplierId);
  const [progress, setProgress] = useState<PublishBatchCounts | null>(null);
  const mutation = useMutation({
    mutationFn: async (input: LabelPrintInput) => {
      const startedAt = new Date();
      const counts = { total: input.shipmentIds.length, startedAt };
      setProgress({ ...counts, finished: 0, lastFinishedAt: null });
      // One call after the other: each one is a run of marketplace calls of its own.
      return await printLabelsInChunks(
        input.shipmentIds,
        async (shipmentIds) =>
          await printSupplierLabelsFn({
            data: {
              supplierId,
              shipmentIds,
              format: input.format,
              renewDocument: input.renewDocument,
            },
          }),
        (finished) => setProgress({ ...counts, finished, lastFinishedAt: new Date() }),
      );
    },
    onSettled: async () => {
      setProgress(null);
      await refresh();
    },
  });
  return { ...mutation, progress };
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
