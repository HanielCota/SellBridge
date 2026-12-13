/** The partner events in the team's words, as the admin "Problemas" page shows them. */
const EVENT_NAMES: Readonly<Record<string, string>> = {
  "account.created": "conta criada",
  "account.linked": "conta ligada",
  "account.confirmed": "conta confirmada",
  "account.needs_support": "conta mandada para o suporte",
  "store.connected": "loja ligada",
  "store.connection_failed": "loja não ligada",
  "setup.product_published": "produto publicado",
  "setup.product_failed": "produto não publicado",
  "setup.completed": "montagem da loja terminada",
  "setup.failed": "montagem da loja parada",
};

const NETWORK_FAILURES: Readonly<Record<string, string>> = {
  timeout: "o tempo de espera acabou",
};

export interface PartnerFailure {
  partnerName: string;
  type: string;
  /** The partner's HTTP answer; null when no answer came back. */
  statusCode: number | null;
  /** The technical failure: `HTTP 400`, `timeout` or a network error code. */
  error: string;
  attempts: number;
  gaveUp: boolean;
}

function eventName(type: string): string {
  const name = EVENT_NAMES[type];
  return name === undefined ? `"${type}"` : `"${name}" (${type})`;
}

function whatHappened(failure: PartnerFailure): string {
  if (failure.statusCode !== null) {
    return `recusou o aviso ${eventName(failure.type)} com o código ${failure.statusCode}`;
  }
  const network = NETWORK_FAILURES[failure.error] ?? `falha de conexão (${failure.error})`;
  return `não recebeu o aviso ${eventName(failure.type)}: ${network}`;
}

function whatComesNext(failure: PartnerFailure): string {
  const times = failure.attempts === 1 ? "1 vez" : `${failure.attempts} vezes`;
  if (failure.gaveUp) {
    return `O SellBridge tentou ${times} e desistiu: este aviso não será mais enviado.`;
  }
  return `O SellBridge tentou ${times} e vai tentar de novo.`;
}

/**
 * The plain sentence for a partner event that was not delivered: who refused, which event and
 * whether SellBridge gave up. It never carries the partner's address, which may hold a secret.
 */
export function partnerFailureText(failure: PartnerFailure): string {
  const partner = failure.partnerName.trim() === "" ? "O parceiro" : failure.partnerName.trim();
  return `${partner} ${whatHappened(failure)}. ${whatComesNext(failure)}`;
}
