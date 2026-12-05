import type { MarketplaceId } from "@sellbridge/marketplaces";

/** Where each marketplace pays out the reseller's sale. */
const SALE_MONEY_DESTINATION: Record<MarketplaceId, string> = {
  shopee: "na sua carteira da Shopee",
  mercado_livre: "na sua conta do Mercado Pago",
  tiktok_shop: "no seu saldo do TikTok Shop",
  mock: "na conta da loja simulada",
};

/**
 * Decision of 04/12/2026: resellers did not know where the sale money lands, so the order says it
 * next to what she pays the supplier.
 */
export function saleMoneySentence(marketplace: MarketplaceId): string {
  return `Depois que o comprador receber o pedido, o dinheiro da venda cai ${SALE_MONEY_DESTINATION[marketplace]}. O SellBridge não segura esse dinheiro.`;
}

/** The same rule on Financeiro, where no single order says which store sold. */
export const SALES_MONEY_OVERVIEW =
  "O dinheiro das suas vendas cai na sua carteira da Shopee ou na sua conta do Mercado Pago, depois da entrega. O fornecedor você paga em cada pedido.";
