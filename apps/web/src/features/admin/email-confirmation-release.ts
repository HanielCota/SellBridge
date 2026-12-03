/** What the server knows when the team asks to mark a customer's e-mail as confirmed. */
export interface EmailConfirmationRequest {
  readonly adminId: string;
  readonly userId: string;
  readonly alreadyVerified: boolean;
  /** True when the request comes from inside a visit to a customer's account. */
  readonly visiting: boolean;
}

/**
 * Why the team may not confirm this e-mail, in the words the screen shows, or null when it may.
 * A visit runs as the customer, so confirming from there would read as the customer's own act.
 */
export function emailConfirmationRefusal(request: EmailConfirmationRequest): string | null {
  if (request.visiting) {
    return "Saia da conta do cliente e confirme o e-mail pela área da equipe.";
  }
  if (request.adminId === request.userId) {
    return "Você não pode confirmar o e-mail da sua própria conta. Use o link que chegou no seu e-mail.";
  }
  if (request.alreadyVerified) {
    return "Este e-mail já está confirmado. Atualize a página para ver a ficha do cliente.";
  }
  return null;
}
