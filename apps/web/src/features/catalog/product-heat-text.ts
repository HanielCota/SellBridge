import {
  PRODUCT_HEAT_WINDOW_IN_DAYS,
  type ProductHeatLevel,
} from "@sellbridge/shared/product-heat";

const unitsFormatter = new Intl.NumberFormat("pt-BR");

export const PRODUCT_HEAT_LABELS: Record<ProductHeatLevel, string> = {
  none: "Sem vendas ainda",
  cold: "Frio",
  warm: "Morno",
  hot: "Quente",
};

export const PRODUCT_HEAT_HINT = `Peças vendidas deste produto nos últimos ${PRODUCT_HEAT_WINDOW_IN_DAYS} dias, somando todas as lojas do SellBridge. Ninguém vê quais lojas venderam.`;

/**
 * "32 peças vendidas em 30 dias". The count is units, not orders: one order of two kits is two
 * pieces, so "vendas" would read as two orders.
 */
export function unitsSoldText(unitsSold: number): string {
  const noun = unitsSold === 1 ? "peça vendida" : "peças vendidas";
  return `${unitsFormatter.format(unitsSold)} ${noun} em ${PRODUCT_HEAT_WINDOW_IN_DAYS} dias`;
}

/** `unitsSoldText`, or null with no sale, where the tag already says it. */
export function recentSalesText(unitsSold: number): string | null {
  if (unitsSold === 0) {
    return null;
  }
  return unitsSoldText(unitsSold);
}
