import { conflictError, validationError } from "@sellbridge/shared/errors";

/** Conversations opened in one notice: enough for a supplier's whole network today. */
export const MAX_SUPPLIER_NOTICE_RECIPIENTS = 200;

/** One notice a minute per person, so a double send or a slip never reaches every store twice. */
export const SUPPLIER_NOTICE_INTERVAL_MILLISECONDS = 60_000;

/** The conversation's title in both inboxes. */
export const SUPPLIER_NOTICE_SUBJECT = "Aviso do fornecedor para as lojas";

/**
 * One store per reseller account, the first in the given order: a reseller with two stores
 * selling the supplier's products gets the notice once.
 */
export function oneStorePerReseller<Store extends { tenantId: string }>(
  stores: readonly Store[],
): Store[] {
  const seen = new Set<string>();
  const picked: Store[] = [];
  for (const store of stores) {
    if (seen.has(store.tenantId)) {
      continue;
    }
    seen.add(store.tenantId);
    picked.push(store);
  }
  return picked;
}

export function assertSupplierNoticeSize(count: number): void {
  if (count === 0) {
    throw validationError(
      "Nenhuma loja vende os seus produtos agora. O aviso vai quando uma loja conectar.",
    );
  }
  if (count > MAX_SUPPLIER_NOTICE_RECIPIENTS) {
    throw validationError(
      `O aviso iria para ${count} revendedores, mais que o limite de ${MAX_SUPPLIER_NOTICE_RECIPIENTS}. Fale com o suporte para mandar a todos.`,
    );
  }
}

/** Refused while the person's last opened conversation is less than a minute old. */
export function assertSupplierNoticeAllowed(lastOpenedAt: Date | null, now: Date): void {
  if (lastOpenedAt === null) {
    return;
  }
  const elapsed = now.getTime() - lastOpenedAt.getTime();
  if (elapsed < SUPPLIER_NOTICE_INTERVAL_MILLISECONDS) {
    throw conflictError(
      "Você acabou de mandar uma mensagem. Espere 1 minuto e envie o aviso de novo.",
    );
  }
}
