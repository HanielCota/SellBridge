/** Longest subject a conversation keeps. */
const SUBJECT_MAX = 120;

const CLOSING =
  "Pode completar o cadastro do produto? Assim que estiver certo, eu publico de novo.";

interface StoreRefusal {
  storeName: string;
  reason: string;
}

/**
 * The notice the supplier reads: which product, in which stores, and what its catalog lacks for
 * each one, since every store marked as told has to be in it.
 */
export function supplierRefusalNoticeText(refusal: {
  listingTitle: string;
  refusals: readonly StoreRefusal[];
}): { subject: string; body: string } {
  const subject = `Falta um dado no cadastro: ${refusal.listingTitle}`.slice(0, SUBJECT_MAX);
  const [only] = refusal.refusals;
  if (refusal.refusals.length === 1 && only !== undefined) {
    const body = [
      `O anúncio "${refusal.listingTitle}" não foi publicado na loja ${only.storeName}.`,
      `Motivo: ${only.reason}`,
      CLOSING,
    ].join("\n\n");
    return { subject, body };
  }
  const perStore = refusal.refusals.map((store) => `- ${store.storeName}: ${store.reason}`);
  const body = [
    `O anúncio "${refusal.listingTitle}" não foi publicado nestas lojas:`,
    perStore.join("\n"),
    CLOSING,
  ].join("\n\n");
  return { subject, body };
}
