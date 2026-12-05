/** Longest subject a conversation keeps. */
const SUBJECT_MAX = 120;

/** The notice the supplier reads: which product, in which store, and what its catalog lacks. */
export function supplierRefusalNoticeText(refusal: {
  listingTitle: string;
  storeName: string;
  reason: string;
}): { subject: string; body: string } {
  const subject = `Falta um dado no cadastro: ${refusal.listingTitle}`.slice(0, SUBJECT_MAX);
  const body = [
    `O anúncio "${refusal.listingTitle}" não foi publicado na loja ${refusal.storeName}.`,
    `Motivo: ${refusal.reason}`,
    "Pode completar o cadastro do produto? Assim que estiver certo, eu publico de novo.",
  ].join("\n\n");
  return { subject, body };
}
