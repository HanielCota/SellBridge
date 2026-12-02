/** Asaas wallet ids are UUIDs (Integrações › Início on the supplier's Asaas account). */
const WALLET_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where the supplier finds the wallet id in its own Asaas account. */
export const WALLET_ID_WHERE = "No Asaas, abra Integrações › Início e copie o Wallet ID.";

/** Why the typed text is not a wallet id, with what to do; null when it looks like one. */
export function walletIdFormatProblem(typed: string): string | null {
  const walletId = typed.trim();
  if (walletId === "") {
    return `Informe o Wallet ID da sua conta no Asaas. ${WALLET_ID_WHERE}`;
  }
  if (!WALLET_ID_PATTERN.test(walletId)) {
    return `Esse Wallet ID não está no formato do Asaas (36 letras e números com hífens, como 0b0e5f0c-1a2b-4c3d-8e4f-5a6b7c8d9e0f). ${WALLET_ID_WHERE}`;
  }
  return null;
}

/**
 * The wallet id as SellBridge keeps it, or why it cannot be used.
 */
export function readOwnWalletId(
  typed: string,
  platformWalletId: string,
): { walletId: string } | { problem: string } {
  const formatProblem = walletIdFormatProblem(typed);
  if (formatProblem !== null) {
    return { problem: formatProblem };
  }
  const walletId = typed.trim().toLowerCase();
  if (walletId === platformWalletId.trim().toLowerCase()) {
    return { problem: `Esse é o Wallet ID do SellBridge, não o seu. ${WALLET_ID_WHERE}` };
  }
  return { walletId };
}

const DOCUMENT_WORDS = /\b(cpf|cnpj)/i;
const ALREADY_TAKEN_WORDS =
  /(j[aá]\s+(est[aá]\s+)?(em uso|cadastrad|vinculad|utilizad|existe)|j[aá] (possui|tem) (uma )?conta)/i;

/**
 * Asaas refused to open the account because its CPF or CNPJ already has an Asaas account. Asaas
 * does not document this refusal's code, so its own words are read.
 */
export function isDocumentTakenRefusal(issues: readonly string[]): boolean {
  return issues.some((issue) => DOCUMENT_WORDS.test(issue) && ALREADY_TAKEN_WORDS.test(issue));
}

/** What the supplier reads when its CNPJ already has an Asaas account. */
export function documentTakenMessage(ownAccountsEnabled: boolean): string {
  if (ownAccountsEnabled) {
    return `Este CNPJ já tem uma conta no Asaas, então não dá para abrir outra. Toque em "Já tenho conta no Asaas" e informe o Wallet ID dela. ${WALLET_ID_WHERE}`;
  }
  return "Este CNPJ já tem uma conta no Asaas, então não dá para abrir outra por aqui. Nossa equipe já foi avisada e vai falar com você para receber pela conta que você já tem.";
}
