import { asaasChargeFeeCents, STANDARD_ASAAS_FEE_RATES } from "./payer-fee.ts";
import {
  PAYMENT_FEE_BASIS_POINTS,
  platformFeeCents,
  type SupplierPayMethod,
} from "./shipment-payments.ts";

/**
 * What a supplier keeps from a sale: the products' price minus SellBridge's 4%. The Asaas fee is
 * paid by the reseller on top of the price since 08/12/2026 (Guilherme: "Do dinheiro que vai para
 * o fornecedor so desconta os 4%").
 */

export class InvalidSupplierAmountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidSupplierAmountError";
  }
}

/** The split of a sold amount, every value in cents. */
export interface SupplierNetAmount {
  soldCents: number;
  platformFeeCents: number;
  netCents: number;
}

/**
 * The Asaas fee a payment of this amount paid before 08/12/2026 cost the supplier, from Asaas's
 * published standard prices, in cents: for statement lines whose real fee was never recorded.
 */
export function asaasFeeEstimateCents(amountCents: number, method: SupplierPayMethod): number {
  return asaasChargeFeeCents(amountCents, method, STANDARD_ASAAS_FEE_RATES);
}

/**
 * What the supplier receives from products sold through SellBridge, for one order or several
 * together (a month): the 4% is taken from the total.
 *
 * @param soldCents - The products' price, without shipping, in cents. A non-negative integer.
 * @returns The split; nothing sold gives zero everywhere.
 * @throws {InvalidSupplierAmountError} When the amount is negative or not an integer.
 *
 * @example
 * supplierNetForOrder(10_000).netCents; // 9600: R$ 100,00 − R$ 4,00
 */
export function supplierNetForOrder(soldCents: number): SupplierNetAmount {
  if (!Number.isInteger(soldCents) || soldCents < 0) {
    throw new InvalidSupplierAmountError(
      `Sold amount must be a non-negative integer: ${soldCents}`,
    );
  }
  const platform = soldCents === 0 ? 0 : platformFeeCents(soldCents, PAYMENT_FEE_BASIS_POINTS);
  return { soldCents, platformFeeCents: platform, netCents: soldCents - platform };
}
