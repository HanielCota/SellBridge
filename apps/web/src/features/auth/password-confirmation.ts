export const CONFIRMATION_EMPTY_MESSAGE = "Digite a senha de novo para confirmar.";
export const CONFIRMATION_MISMATCH_MESSAGE =
  "As duas senhas estão diferentes. Digite a mesma senha nos dois campos.";

/** What to tell her about the repeated password, or null when it matches. */
export function confirmationProblem(password: string, confirmation: string): string | null {
  if (confirmation === "") {
    return CONFIRMATION_EMPTY_MESSAGE;
  }
  if (confirmation !== password) {
    return CONFIRMATION_MISMATCH_MESSAGE;
  }
  return null;
}
