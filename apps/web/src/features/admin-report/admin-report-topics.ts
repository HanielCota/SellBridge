import type { TicketCategory } from "@sellbridge/shared/ticket-rules";

/**
 * One name per topic for the whole report, its PDF and its spreadsheets: the reseller's words on
 * the help form, with the supplier's side folded in ("Anúncios e produtos"), so a topic never
 * shows under two names on the same page.
 */
export const REPORT_TOPIC_LABELS: Record<TicketCategory, string> = {
  order: "Pedido ou entrega",
  payment: "Dinheiro das vendas ou cobrança",
  store: "Minha loja conectada",
  listing: "Anúncios e produtos",
  account: "Minha conta",
  other: "Outro assunto",
};
