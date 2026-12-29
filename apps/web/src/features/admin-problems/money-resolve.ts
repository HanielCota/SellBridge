import { formatCents } from "@sellbridge/shared/money";

/** Where the money of a refund or protected-payment problem stands. */
export type MoneyProblemState =
  | { kind: "manual_refund"; amountCents: number; refunded: boolean }
  | { kind: "held_payment"; amountCents: number; decidable: boolean }
  /** A paid parcel not shipped in time, before anybody gave the money back. */
  | { kind: "late_parcel"; amountCents: number; waiting: boolean }
  /** The same parcel while the marketplace decides on the buyer's request to cancel. */
  | { kind: "cancel_review"; amountCents: number };

interface TeamRefundRead {
  state: "late" | "cancel_review" | "refused" | "asked" | "refunded";
  amountCents: number;
}

function teamRefundState(refund: TeamRefundRead | null): MoneyProblemState {
  if (refund === null) {
    return { kind: "late_parcel", amountCents: 0, waiting: false };
  }
  const { amountCents, state } = refund;
  if (state === "late") {
    return { kind: "late_parcel", amountCents, waiting: true };
  }
  if (state === "cancel_review") {
    return { kind: "cancel_review", amountCents };
  }
  return { kind: "manual_refund", amountCents, refunded: state === "refunded" };
}

interface MoneyRead<TData> {
  data: TData | undefined;
  isError: boolean;
}

/**
 * Where the money stands from its reads; null while they load. "unreadable" when the read failed
 * (the payment is gone, for one): the problem must still be resolvable, or it would stay open and
 * unpruned forever.
 */
export function moneyStateOf(input: {
  manualRefund: MoneyRead<{ amountCents: number; refunded: boolean }> | null;
  heldPayment: MoneyRead<{ amountCents: number; decidable: boolean }> | null;
  /** The read is null when nothing is left to give back. */
  teamRefund?: MoneyRead<TeamRefundRead | null> | null;
}): MoneyProblemState | "unreadable" | null {
  const { manualRefund, heldPayment, teamRefund = null } = input;
  if (manualRefund !== null && manualRefund.data !== undefined) {
    const { amountCents, refunded } = manualRefund.data;
    return { kind: "manual_refund", amountCents, refunded };
  }
  if (heldPayment !== null && heldPayment.data !== undefined) {
    const { amountCents, decidable } = heldPayment.data;
    return { kind: "held_payment", amountCents, decidable };
  }
  if (manualRefund === null && teamRefund !== null && teamRefund.data !== undefined) {
    return teamRefundState(teamRefund.data);
  }
  if ([manualRefund, heldPayment, teamRefund].some((read) => read?.isError === true)) {
    return "unreadable";
  }
  return null;
}

export interface ResolveConfirmation {
  title: string;
  description: string;
  confirmLabel: string;
}

function moneyStillWaits(state: MoneyProblemState): boolean {
  if (state.kind === "manual_refund") {
    return !state.refunded;
  }
  if (state.kind === "cancel_review") {
    return true;
  }
  return state.kind === "late_parcel" ? state.waiting : state.decidable;
}

/**
 * The question "Marcar como resolvido" asks while the money has not moved yet: resolving takes
 * the problem off the open list, so nobody would be reminded of it. Null once the money moved.
 */
export function moneyResolveConfirmation(state: MoneyProblemState): ResolveConfirmation | null {
  if (!moneyStillWaits(state)) {
    return null;
  }
  const amount = formatCents(state.amountCents);
  if (state.kind === "manual_refund") {
    return {
      title: "O dinheiro já voltou ao revendedor?",
      description: `O Asaas ainda não confirmou a devolução de ${amount}. Marcando como resolvido, ela sai da lista de problemas em aberto e ninguém mais é lembrado dela. Marque só se o revendedor já recebeu o dinheiro.`,
      confirmLabel: "Marcar como resolvido",
    };
  }
  if (state.kind === "late_parcel") {
    return {
      title: "Resolver sem devolver o dinheiro?",
      description: `Os ${amount} ainda não voltaram ao revendedor. Marcando como resolvido, o pagamento sai da lista de problemas em aberto. Marque só se o fornecedor já enviou o produto.`,
      confirmLabel: "Marcar como resolvido sem devolver",
    };
  }
  if (state.kind === "cancel_review") {
    return {
      title: "Resolver antes de a Shopee decidir?",
      description: `A Shopee ainda não decidiu o cancelamento, e os ${amount} não voltaram ao revendedor. Marcando como resolvido, o pagamento sai da lista de problemas em aberto.`,
      confirmLabel: "Marcar como resolvido sem esperar",
    };
  }
  return {
    title: "Resolver sem decidir o pagamento?",
    description: `Ninguém escolheu ainda se os ${amount} guardados voltam ao revendedor ou vão ao fornecedor. Marcando como resolvido, o pagamento sai da lista de problemas em aberto sem decisão.`,
    confirmLabel: "Marcar como resolvido sem decidir",
  };
}

/** The line under the button while the money waits; null once it moved. */
export function moneyResolveHint(state: MoneyProblemState): string | null {
  if (!moneyStillWaits(state)) {
    return null;
  }
  if (state.kind === "manual_refund") {
    return "Marque depois que o Asaas confirmar a devolução: o pagamento aparece como devolvido aqui sozinho.";
  }
  if (state.kind === "late_parcel") {
    return "Devolva pelo botão acima ou, se o fornecedor já enviou, marque como resolvido.";
  }
  if (state.kind === "cancel_review") {
    return "Espere a decisão da Shopee: é ela que diz se o dinheiro volta.";
  }
  return "Escolha acima para onde vai o dinheiro; depois marque como resolvido.";
}
