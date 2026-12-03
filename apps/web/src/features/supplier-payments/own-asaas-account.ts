import { formatCnpj } from "@sellbridge/shared/account-documents";

/** Where the supplier creates the key in its own Asaas account. */
export const API_KEY_WHERE =
  "No site do Asaas, abra Integrações › Chaves de API, toque em Gerar chave e deixe desmarcada a opção de saque.";

/** Where the supplier turns on the split its charges need. */
export const SPLIT_WHERE =
  "No site do Asaas, abra Integrações › Segurança e toque em Habilitar Split.";

export const API_KEY_MAX_LENGTH = 300;
const ASAAS_KEY_PREFIX = "$aact_";
const SANDBOX_KEY_PREFIX = "$aact_hmlg_";

/**
 * Why the pasted text is not a key SellBridge can use here, with what to do; null when it looks
 * like one. Asaas keys start with `$aact_`, and sandbox ones with `$aact_hmlg_`.
 */
export function apiKeyFormatProblem(typed: string, sandbox: boolean): string | null {
  const key = typed.trim();
  if (key === "") {
    return `Cole a chave de API da sua conta do Asaas. ${API_KEY_WHERE}`;
  }
  if (key.length > API_KEY_MAX_LENGTH) {
    return "Isso é longo demais para ser uma chave do Asaas. Copie de novo só a chave, sem outros textos.";
  }
  if (!key.startsWith(ASAAS_KEY_PREFIX)) {
    return `Isso não é uma chave de API do Asaas: ela começa com ${ASAAS_KEY_PREFIX}. ${API_KEY_WHERE}`;
  }
  const sandboxKey = key.startsWith(SANDBOX_KEY_PREFIX);
  if (sandbox && !sandboxKey) {
    return "Este é o site de testes do SellBridge: use uma chave do sandbox do Asaas, nunca a da sua conta real.";
  }
  if (!sandbox && sandboxKey) {
    return "Essa chave é do ambiente de testes do Asaas (sandbox). Gere a chave na sua conta de verdade, em asaas.com.";
  }
  return null;
}

/** Shows a CNPJ with its dots and dashes, or a CPF as it came. */
export function shownDocument(digits: string): string {
  return digits.length === 14 ? formatCnpj(digits) : digits;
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

/** The button that connects the Asaas account a supplier already has. */
export const CONNECT_OWN_ACCOUNT_LABEL = "Conectar minha conta do Asaas";

/** What the supplier reads when its CNPJ already has an Asaas account. */
export function documentTakenMessage(ownAccountsEnabled: boolean): string {
  if (ownAccountsEnabled) {
    return `Este CNPJ já tem uma conta no Asaas, então não dá para abrir outra. Toque em "${CONNECT_OWN_ACCOUNT_LABEL}" para receber nela.`;
  }
  return "Este CNPJ já tem uma conta no Asaas, então não dá para abrir outra por aqui. Nossa equipe já foi avisada e vai falar com você para receber pela conta que você já tem.";
}
