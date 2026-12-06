import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supplierInvoiceModelNotice, supplierKeepDirectInvoice } from "./invoice-model.functions";

function invoiceModelNoticeKey(supplierId: string) {
  return ["supplier-panel", "invoice-model", supplierId] as const;
}

/** The saved model, whether the supplier still has to confirm the direct note, and "keep it". */
export function useDirectInvoiceChoice(supplierId: string) {
  const queryClient = useQueryClient();
  const notice = useQuery({
    queryKey: invoiceModelNoticeKey(supplierId),
    queryFn: async () => await supplierInvoiceModelNotice({ data: { supplierId } }),
  });
  const keep = useMutation({
    mutationFn: async () => await supplierKeepDirectInvoice({ data: { supplierId } }),
    // The whole panel: the home's "Precisa de você" also asks about the direct note.
    onSettled: async () => await queryClient.invalidateQueries({ queryKey: ["supplier-panel"] }),
  });
  return {
    savedModel: notice.data?.savedModel ?? null,
    unconfirmed: notice.data?.directInvoiceUnconfirmed === true,
    keep,
  };
}
