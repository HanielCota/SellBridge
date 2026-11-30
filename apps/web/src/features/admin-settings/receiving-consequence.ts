/** The two receiving switches as saved, plus how many suppliers still lack the account. */
export interface ReceivingState {
  requireReceivingAccount: boolean;
  paymentBeforePreparing: boolean;
  suppliersWithoutAccount: number;
}

function suppliersPhrase(total: number): string {
  if (total === 1) {
    return "1 fornecedor ainda não tem";
  }
  return `${total} fornecedores ainda não têm`;
}

/** What saving changes, one line each (only what changes). */
export function receivingConsequenceLines(
  view: ReceivingState,
  choice: Omit<ReceivingState, "suppliersWithoutAccount">,
): string[] {
  const lines: string[] = [];
  if (choice.requireReceivingAccount && !view.requireReceivingAccount) {
    lines.push(
      `${suppliersPhrase(view.suppliersWithoutAccount)} a conta aprovada: os produtos somem do catálogo e os pedidos novos esperam a conta.`,
      "Os anúncios que já estão no ar continuam.",
    );
  }
  if (choice.paymentBeforePreparing && !view.paymentBeforePreparing) {
    lines.push(
      "Pedidos novos só são aceitos depois que o revendedor paga o fornecedor pelo Asaas.",
    );
  }
  if (!choice.requireReceivingAccount && view.requireReceivingAccount) {
    lines.push("Fornecedores sem conta voltam ao catálogo e os pedidos parados seguem.");
  }
  if (!choice.paymentBeforePreparing && view.paymentBeforePreparing) {
    lines.push("Os fornecedores voltam a aceitar pedidos antes do pagamento.");
  }
  return lines;
}
