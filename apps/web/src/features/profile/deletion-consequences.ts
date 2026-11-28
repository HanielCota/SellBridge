import type { ProfileKind } from "@sellbridge/shared/profile-kind";

/** The line above the list: what the list is about, per profile. */
const INTRO: Readonly<Record<ProfileKind, string>> = {
  seller: "Não dá para desfazer. Se você é o único dono da conta de revendedor:",
  supplier: "Não dá para desfazer. Se você é o único dono da conta de fornecedor:",
};

/**
 * What deleting the account does, per profile (see `deleteTenantData`): a reseller's stores,
 * sales and plan go; a supplier's catalog stays with the SellBridge team, but its sales close and
 * its ERP and payment connections are deleted.
 */
const CONSEQUENCES: Readonly<Record<ProfileKind, readonly string[]>> = {
  seller: [
    "Sua assinatura é cancelada na hora, sem devolução. Pagou a primeira mensalidade há 7 dias ou menos? Use “Só cancelar o plano” em Assinatura: assim o valor volta inteiro.",
    "As lojas são desconectadas e os anúncios pausados no marketplace.",
    "Pedidos, anúncios, chamados e dados de cadastro são apagados.",
  ],
  supplier: [
    "Sua loja fecha para vendas: os anúncios dos revendedores com seus produtos ficam sem estoque.",
    "As conexões com o ERP e com a conta de recebimento são apagadas.",
    "Pedidos, chamados e dados de cadastro são apagados. Os produtos ficam com a equipe do SellBridge.",
  ],
};

export function deletionIntro(kind: ProfileKind): string {
  return INTRO[kind];
}

export function deletionConsequences(kind: ProfileKind): readonly string[] {
  return CONSEQUENCES[kind];
}
