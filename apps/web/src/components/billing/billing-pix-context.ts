import { createContext, useContext } from "react";
import type { BillingPix } from "@/features/billing/billing-payment";

export const ShowBillingPixContext = createContext<((pix: BillingPix) => void) | null>(null);

/** Opens the plan's Pix window; null outside the subscription page, where the Asaas page opens. */
export function useShowBillingPix() {
  return useContext(ShowBillingPixContext);
}
