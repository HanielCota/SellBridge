import type { PixCharge } from "@/features/supplier-payments/supplier-checkout";

/** A plan charge paid by Pix inside SellBridge. */
export interface BillingPix extends PixCharge {
  /** The gateway's charge, read again to see when it is paid. */
  readonly paymentId: string;
  readonly amountCents: number;
  /** What the money is for, e.g. "SellBridge Profissional · mensalidade". */
  readonly description: string;
}

/**
 * What a click on pay opens: the Pix code inside SellBridge when there is one, otherwise the
 * gateway's page (card, or a Pix code the gateway could not give); nothing when no payment is due.
 */
export interface BillingPayment {
  readonly url: string | null;
  readonly pix?: BillingPix;
}
