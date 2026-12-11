export const LOJA_PRONTA_CLAIM_PATH = "/beneficio-loja-pronta";
export const LOJA_PRONTA_CLAIM_ACTION = "/api/auth/loja-pronta/claim";

/** The signed-in session that tries to confirm a pending Loja Pronta link. */
export interface ConfirmingSession {
  userId: string;
  isCustomer: boolean;
  impersonated: boolean;
  openedByPartnerBridge: boolean;
}

/** A linked account opens through the bridge only once its owner confirmed the link. */
export function bridgeEntryFor(linked: { ownerConfirmed: boolean }): "open" | "confirm" {
  return linked.ownerConfirmed ? "open" : "confirm";
}

/**
 * Only the owner of the linked account, signed in to SellBridge herself (password, and 2FA when
 * she has it), confirms a pending link: never a support visit nor a session the bridge opened.
 */
export function mayConfirmPendingLink(session: ConfirmingSession, linkedUserId: string): boolean {
  return (
    session.userId === linkedUserId &&
    session.isCustomer &&
    !session.impersonated &&
    !session.openedByPartnerBridge
  );
}
