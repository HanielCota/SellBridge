import { forbiddenError } from "@sellbridge/shared/errors";

/*
 * What the team may do inside a customer's account, as plain rules with no database: the server
 * functions' middleware, the support routes and the tests all read them from here.
 */

/**
 * Server functions the team must not run inside a customer's account, with what the refusal
 * says: they speak in the customer's name to support or to a supplier, or clear what is new for
 * them. Everything else a visit may do, recorded under the admin's name (stores, keys, webhooks,
 * billing, holder and company data, terms and contract included).
 * Matched by the function's name: a test checks every name still exists.
 */
export const BLOCKED_WHILE_IMPERSONATING: Readonly<Record<string, string>> = {
  // A ticket opened in the customer's name would keep the account open to the team after the
  // ticket that justified the visit is closed. Named "area.action": it is an HTTP route.
  "support.createTicket": "abrir um chamado em nome do cliente",
  // The rating feeds the team's satisfaction metrics: an agent inside the account would grade
  // their own service in the customer's name.
  rateMyTicket: "avaliar o atendimento",
  // "Sim, resolveu" records that the customer confirmed the fix; the team closes the
  // ticket from its own inbox instead.
  closeMyTicket: "encerrar o chamado em nome do cliente",
  // The supplier would read the team's words as the customer's: the visit only looks.
  "supplierSupport.createConversation": "abrir uma conversa com o fornecedor em nome do cliente",
  "supplierSupport.reply": "escrever numa conversa com o fornecedor em nome do cliente",
  closeMyConversation: "encerrar a conversa com o fornecedor em nome do cliente",
  finishMyConversation: "finalizar a conversa com a loja em nome do fornecedor",
  // The bell is the customer's own to-do list: the visit reads it but leaves what is new as new.
  markNotificationsSeenFn: "marcar os avisos como vistos",
  clearNotificationsFn: "limpar os avisos",
};

/** Writes too small to land in the customer's timeline (read markers). */
export const QUIET_WHILE_IMPERSONATING: ReadonlySet<string> = new Set(["markMyTicketRead"]);

export interface ImpersonatedCall {
  /** The admin behind the session, or null for the customer's own session. */
  impersonatedBy: string | null;
  customerId: string;
  functionName: string;
  method: string;
}

/** Throws when the call is one an admin may not make as the customer. */
export function assertAllowedWhileImpersonating(call: ImpersonatedCall): void {
  if (typeof call.impersonatedBy !== "string") {
    return;
  }
  const action = BLOCKED_WHILE_IMPERSONATING[call.functionName];
  if (action === undefined) {
    return;
  }
  throw forbiddenError(`Não é possível ${action} durante o acesso como cliente`);
}

/** Whether a call that went through is recorded in the customer's timeline under the admin. */
export function isRecordedImpersonatedCall(call: ImpersonatedCall): boolean {
  return (
    typeof call.impersonatedBy === "string" &&
    call.method === "POST" &&
    !QUIET_WHILE_IMPERSONATING.has(call.functionName)
  );
}

/**
 * A customer's message reopens a closed ticket, and an open ticket lets agents and supervisors
 * into the account. During a visit the team would reopen it in the customer's name and keep the
 * door open after the ticket that justified the visit is closed, so that reply is refused.
 */
export function assertVisitKeepsTicketClosed(input: {
  impersonatedBy: string | null;
  ticketStatus: string;
}): void {
  if (input.impersonatedBy === null || input.ticketStatus !== "closed") {
    return;
  }
  throw forbiddenError(
    "Durante o acesso como cliente, não é possível reabrir um chamado encerrado",
  );
}
