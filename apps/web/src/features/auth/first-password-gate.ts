/**
 * Whether the signed-in student must swap Loja Pronta's provisional password for her own before
 * using the app. A support visit is never sent there: only she can choose it.
 */
export function needsOwnPassword(session: {
  mustChangePassword: boolean;
  impersonatedBy: string | null;
}): boolean {
  return session.mustChangePassword && session.impersonatedBy === null;
}
