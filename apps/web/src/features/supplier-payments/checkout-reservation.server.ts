import {
  findShipmentPayment,
  openCheckoutUrl,
  startShipmentPayment,
  type PayableShipment,
  type ShipmentPayment,
} from "@sellbridge/database/repositories";
import { validationError } from "@sellbridge/shared/errors";
import { PAYMENT_FEE_BASIS_POINTS, platformFeeCents } from "@sellbridge/shared/shipment-payments";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import type { PaymentProviderName } from "@sellbridge/shared/payment-accounts";
import { redirectCheckout, type SupplierCheckout } from "./supplier-checkout";
import { alreadyPaidMessage, inReviewMessage } from "./payment-policy.server";

export function orderPageUrl(orderId: string, shipmentId: string): string {
  const url = new URL(`/pedidos/${orderId}`, environment.APP_URL);
  url.searchParams.set("envio", shipmentId);
  return url.toString();
}

/**
 * Longer than the slowest checkout: opening an Asaas charge takes up to six calls of 15 s each
 * (list, remove a stale one, customer, create, Pix code). A shorter hold would let a second click
 * open another charge while the first is still being made. A failed attempt frees it right away.
 */
const CHECKOUT_RESERVATION_IN_MS = 3 * 60_000;

/** Why no new checkout was opened, after another request or a payment got there first. */
export async function refusedCheckout(shipmentId: string): Promise<SupplierCheckout> {
  const current = await findShipmentPayment(database, shipmentId);
  const open = openCheckoutUrl(current, new Date());
  // An Asaas charge is paid inside SellBridge: its stored page is never handed out.
  if (open !== null && current?.provider === "mercado_pago") {
    return redirectCheckout(open);
  }
  if (current?.status === "pending") {
    throw validationError("O pagamento já está sendo aberto. Tente de novo em alguns segundos.");
  }
  if (current?.status === "in_process") {
    throw validationError(inReviewMessage(current.provider));
  }
  throw validationError(alreadyPaidMessage(current));
}

/** Reserving the parcel makes a second click or tab wait instead of opening another checkout. */
export async function reserveParcel(
  payable: PayableShipment,
  provider: PaymentProviderName,
  payerFeeCents = 0,
): Promise<ShipmentPayment | null> {
  const now = new Date();
  return startShipmentPayment(database, {
    shipmentId: payable.shipmentId,
    supplierId: payable.supplierId,
    provider,
    amountCents: payable.amountCents,
    platformFeeCents: platformFeeCents(payable.amountCents, PAYMENT_FEE_BASIS_POINTS),
    platformFeeBasisPoints: PAYMENT_FEE_BASIS_POINTS,
    payerFeeCents,
    now,
    reservedUntil: new Date(now.getTime() + CHECKOUT_RESERVATION_IN_MS),
  });
}
