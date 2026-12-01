import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { PixPaymentDialog } from "@/components/payments/pix-payment-dialog";
import type { BillingPix } from "@/features/billing/billing-payment";
import { checkBillingPix } from "@/features/billing/billing.functions";
import { billingQueryOptions } from "@/features/billing/billing.queries";
import { ShowBillingPixContext } from "./billing-pix-context";

const PIX_CHECK_INTERVAL_IN_MS = 4000;

/**
 * While the Pix window is open the charge is read every few seconds and when the reseller comes
 * back from the bank app; once paid, the page reads the subscription again and shows the plan.
 */
function useBillingPixWaiting(paymentId: string | null, open: boolean, close: () => void) {
  const queryClient = useQueryClient();
  const check = useQuery({
    queryKey: ["billing", "pix", paymentId],
    queryFn: async () => checkBillingPix({ data: { paymentId: paymentId ?? "" } }),
    enabled: open && paymentId !== null,
    refetchInterval: open ? PIX_CHECK_INTERVAL_IN_MS : false,
    staleTime: 0,
  });
  const { refetch } = check;
  useEffect(() => {
    const checkOnReturn = () => {
      if (open && document.visibilityState === "visible") void refetch();
    };
    document.addEventListener("visibilitychange", checkOnReturn);
    return () => document.removeEventListener("visibilitychange", checkOnReturn);
  }, [open, refetch]);
  const paid = check.data?.paid === true;
  useEffect(() => {
    if (!open || !paid) return;
    close();
    toast.success("Pix recebido. Seu plano já está ativo.");
    void queryClient.invalidateQueries({ queryKey: billingQueryOptions().queryKey });
  }, [open, paid, close, queryClient]);
}

/** The plan's Pix window, opened by any pay action on the page; `onShow` closes the dialog behind. */
export function BillingPixProvider({
  children,
  onShow,
}: {
  children: ReactNode;
  onShow: () => void;
}) {
  const [pix, setPix] = useState<BillingPix | null>(null);
  const [open, setOpen] = useState(false);
  const show = useCallback(
    (next: BillingPix) => {
      setPix(next);
      setOpen(true);
      onShow();
    },
    [onShow],
  );
  const close = useCallback(() => setOpen(false), []);
  useBillingPixWaiting(pix?.paymentId ?? null, open, close);
  return (
    <ShowBillingPixContext.Provider value={show}>
      {children}
      {pix === null ? null : (
        <PixPaymentDialog
          open={open}
          onOpenChange={setOpen}
          amountCents={pix.amountCents}
          payeeLine={pix.description}
          pix={pix}
        />
      )}
    </ShowBillingPixContext.Provider>
  );
}
