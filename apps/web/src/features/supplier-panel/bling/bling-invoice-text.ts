import type { InvoiceModel } from "@sellbridge/shared/supplier-invoice";

const EARLIER_ORDERS = "Pedidos que já chegaram não ganham nota aqui.";
const AFTER_ENABLING = `${EARLIER_ORDERS} Para desligar, é só voltar a chave.`;
// Venda à ordem has no switch: its notes stop only with the direct note.
const AFTER_ENABLING_ON_BEHALF = `${EARLIER_ORDERS} Para parar, escolha “No nome do revendedor” em “Como sai a nota” e salve.`;

/** What turning on "Nota fiscal pelo Bling" does, in the words of the invoice model chosen. */
export function enableInvoicingDescription(model: InvoiceModel): string {
  if (model === "on_behalf") {
    return `A partir de agora, cada pedido novo seu gera notas fiscais de verdade no seu Bling, enviadas para a SEFAZ: a remessa, que vai na caixa, e a venda para o revendedor. Quando o revendedor vende como pessoa física, sai a nota direta, no nome do revendedor. ${AFTER_ENABLING_ON_BEHALF}`;
  }
  return `A partir de agora, cada pedido novo seu gera uma nota fiscal de verdade no seu Bling, enviada para a SEFAZ, no nome do revendedor e com o endereço de entrega do comprador escrito nela. ${AFTER_ENABLING}`;
}
