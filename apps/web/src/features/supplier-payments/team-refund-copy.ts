import type { TeamRefundView } from "./team-refund.server";

type RefundFacts = Pick<
  TeamRefundView,
  "state" | "actionable" | "orderNumber" | "resellerName" | "supplierName"
>;

/** What the team reads about one refund: how it stands and what to check before acting. */
export function teamRefundLines(
  refund: RefundFacts,
  input: { amount: string; day: string },
): string[] {
  const { amount, day } = input;
  if (refund.state === "late") {
    return [
      `${refund.supplierName} não enviou o pedido ${refund.orderNumber} no prazo, e ${refund.resellerName} pagou ${amount}. A devolução podia sair desde ${day}.`,
      "Confira com o fornecedor antes: devolva só se o produto não saiu.",
    ];
  }
  if (refund.state === "cancel_review") {
    return [
      `O comprador pediu para cancelar o pedido ${refund.orderNumber} em ${day}, e a Shopee ainda não decidiu. O fornecedor ${refund.supplierName} foi avisado para não postar, e os ${amount} esperam a decisão.`,
      `Se a Shopee cancelar a venda, o dinheiro volta sozinho para ${refund.resellerName}. Se ela mantiver, o fornecedor ganha de volta o tempo parado, e a devolução só aparece aqui se ele passar do novo prazo.`,
    ];
  }
  if (refund.state === "refused" && !refund.actionable) {
    return [
      `O Asaas não devolveu ${amount} sozinho, e daqui não dá para pedir de novo. O passo a passo da devolução manual está em Problemas.`,
    ];
  }
  if (refund.state === "refused") {
    return [
      `O Asaas recusou devolver ${amount} em ${day}. Se o motivo já foi resolvido (faltava saldo na conta do fornecedor, por exemplo), peça de novo.`,
    ];
  }
  if (refund.state === "asked") {
    return [
      `Devolução pedida em ${day}. Ela só aparece como feita quando o Asaas confirmar que o dinheiro voltou.`,
    ];
  }
  return [`O Asaas confirmou: ${amount} voltaram para ${refund.resellerName}.`];
}

/** The button and its confirmation, with what happens written out. */
export function teamRefundAction(refund: RefundFacts, amount: string) {
  if (refund.state === "refused") {
    return {
      button: "Pedir de novo ao Asaas",
      title: "Pedir a devolução de novo?",
      consequence: `O SellBridge pede ao Asaas para devolver ${amount} a ${refund.resellerName} nos próximos minutos. Se essa devolução já estiver no Asaas, ele não pede outra.`,
    };
  }
  return {
    button: "Devolver ao revendedor",
    title: "Devolver o pagamento ao revendedor?",
    consequence: `O envio é cancelado, o fornecedor é avisado para não postar, e ${amount} voltam para ${refund.resellerName} pelo Asaas nos próximos minutos. Não dá para desfazer. A venda continua aberta no canal: quem cancela lá é o revendedor.`,
  };
}
