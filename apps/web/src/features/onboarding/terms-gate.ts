/**
 * Whether the signed-in person must accept the terms in force before using the app (item 26.a,
 * L4). An admin visiting a customer is never sent there, but may open the page and accept.
 */
export function needsTermsAcceptance(session: {
  termsAccepted: boolean;
  impersonatedBy: string | null;
}): boolean {
  return !session.termsAccepted && session.impersonatedBy === null;
}
