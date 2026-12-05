import { cnpjCharactersOf, formatCnpj } from "./account-documents.ts";

/**
 * Why the connected Bling cannot issue this company's notes, in the company's words, or null when
 * it can: Bling holds the company's own CNPJ for the account. A Bling of another company issues
 * real notes at SEFAZ in that company's name.
 *
 * @param blingCnpj - The CNPJ Bling holds for the account, as Bling writes it; null when none.
 * @param companyCnpj - The company's CNPJ in SellBridge, with or without punctuation.
 */
export function blingCompanyProblem(blingCnpj: string | null, companyCnpj: string): string | null {
  const own = cnpjCharactersOf(companyCnpj);
  const connected = blingCnpj === null ? "" : cnpjCharactersOf(blingCnpj);
  if (connected === own) {
    return null;
  }
  if (connected === "") {
    return `O Bling conectado não tem CNPJ cadastrado, e as notas precisam sair pela sua empresa, CNPJ ${formatCnpj(own)}.`;
  }
  return `O Bling conectado é de outra empresa, CNPJ ${formatCnpj(connected)}, e as notas precisam sair pela sua empresa, CNPJ ${formatCnpj(own)}.`;
}
