import type { SupplierSalesSituation } from "@sellbridge/shared/supplier-panel-sales";
import type { TrendPolarity } from "@/features/reports/trend-tone";

/** How the home names the money and the pieces of the orders on screen. */
export interface SupplierAmountLabels {
  amount: string;
  amountInPeriod: string;
  units: string;
  unitsInPeriod: string;
}

/**
 * What the sold orders are worth to the supplier. Not "a receber": an order paid by Mercado Pago
 * is already in the supplier's account, and the label must not say the money is still to come.
 */
const SOLD: SupplierAmountLabels = {
  amount: "Valor vendido",
  amountInPeriod: "Valor vendido no período",
  units: "Unidades vendidas",
  unitsInPeriod: "Unidades vendidas no período",
};

/** Cancelled and returned orders are money that stayed out, as the period sentence says. */
const LEFT_OUT: SupplierAmountLabels = {
  amount: "Ficou de fora",
  amountInPeriod: "Ficou de fora no período",
  units: "Unidades canceladas ou devolvidas",
  unitsInPeriod: "Unidades canceladas ou devolvidas no período",
};

export function supplierAmountLabels(situation: SupplierSalesSituation): SupplierAmountLabels {
  return situation === "lost" ? LEFT_OUT : SOLD;
}

/**
 * Whether a rise is good news for the orders on screen: more cancelled or returned orders is bad,
 * so their tags turn red when they grow.
 */
export function supplierTrendPolarity(situation: SupplierSalesSituation): TrendPolarity {
  return situation === "lost" ? "lower-is-better" : "higher-is-better";
}
