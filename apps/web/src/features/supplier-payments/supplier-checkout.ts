/** A Pix charge the reseller pays inside SellBridge. */
export interface PixCharge {
  /** PNG of the QR code, in base64 without the `data:` prefix. */
  readonly qrCodePngBase64: string;
  readonly copyCode: string;
  /** ISO date-time; null when the gateway gave no deadline. */
  readonly validUntil: string | null;
}

/**
 * How the reseller pays after the click: inside SellBridge (Pix code or card form) or, on the
 * hidden Mercado Pago path, on the provider's page.
 */
export type SupplierCheckout =
  | { readonly kind: "redirect"; readonly checkoutUrl: string }
  /** `amountCents`: what the charge asks, the products plus the payment fee, in cents. */
  | { readonly kind: "pix"; readonly pix: PixCharge; readonly amountCents: number }
  | { readonly kind: "card"; readonly amountCents: number };

export function redirectCheckout(checkoutUrl: string): SupplierCheckout {
  return { kind: "redirect", checkoutUrl };
}
