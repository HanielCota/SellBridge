import { formatCents } from "@sellbridge/shared/money";
import { formatDeadlineDay } from "@/lib/relative-time";
import type {
  ShipmentPaymentRefundReason,
  SupplierPaymentBadge,
} from "@sellbridge/shared/shipment-payments";

const REASON_SENTENCES: Record<ShipmentPaymentRefundReason, string> = {
  not_dispatched: "O fornecedor não postou o envio no prazo.",
  cancelled: "O envio foi cancelado.",
  returned: "O envio voltou para o fornecedor.",
  not_delivered: "O envio não foi entregue.",
  team: "Nossa equipe analisou o caso e decidiu devolver o pagamento.",
};

// Asaas is never named to the reseller (Guilherme, 28/11/2026): the payment happens inside SellBridge.
const GATEWAY_NAMES = { mercado_pago: "Mercado Pago", asaas: null } as const;

/** " pelo Mercado Pago", or nothing for the gateway the reseller never sees. */
function through(gateway: string | null): string {
  return gateway === null ? "" : ` pelo ${gateway}`;
}

export interface RefundView {
  reason: ShipmentPaymentRefundReason | null;
  /** The provider refused the refund: the team takes it from here. */
  failed: boolean;
}

/** A refund the team makes by hand, asked for through a support ticket. */
export interface ManualRefundView {
  /** A ticket already open about the order (about the refund or not), or null. */
  ticketId: string | null;
  /** The last moment before Asaas releases the money to the supplier (ISO), or null when unknown. */
  askUntil: string | null;
}

/** Who gives the money back, and what the reseller does next: ask, or follow the ticket. */
function manualRefundSentence(manual: ManualRefundView, amount: string, now: Date): string {
  const who = `Quem devolve os ${amount} é a equipe do SellBridge.`;
  if (manual.ticketId !== null) {
    // The open ticket may be about something else on the order, so it is not called a refund request.
    return `${who} Você já tem um chamado aberto sobre este pedido: peça a devolução por lá.`;
  }
  if (manual.askUntil === null) {
    return `${who} Peça a devolução pelo botão abaixo.`;
  }
  const askUntil = new Date(manual.askUntil);
  if (now.getTime() > askUntil.getTime()) {
    return `${who} O valor já foi liberado ao fornecedor, então a equipe acerta a devolução com ele. Peça pelo botão abaixo.`;
  }
  const day = formatDeadlineDay(askUntil, now);
  return `${who} Peça a devolução pelo botão abaixo: o prazo vai até ${day}, e depois dessa data o valor é liberado ao fornecedor.`;
}

/** How Asaas gives a card payment back: the card company decides when the bill shows it. */
export const CARD_REFUND_TIMING =
  "O estorno aparece na fatura do cartão em até 10 dias úteis, ou na fatura seguinte se a atual já fechou.";

/** The card and Pix words of every payment method Asaas and Mercado Pago report. */
export const CARD_METHODS: ReadonlySet<string> = new Set(["CREDIT_CARD", "credit_card"]);
export const PIX_METHODS: ReadonlySet<string> = new Set(["PIX", "pix", "bank_transfer"]);

/** How the money is coming back, said by the way it was paid. */
function refundUnderWaySentence(input: {
  amount: string;
  gateway: string | null;
  paymentMethod: string | null;
}): string {
  const { amount, gateway, paymentMethod } = input;
  if (paymentMethod !== null && CARD_METHODS.has(paymentMethod)) {
    return `Estamos devolvendo ${amount} no seu cartão${through(gateway)}. ${CARD_REFUND_TIMING}`;
  }
  if (paymentMethod !== null && PIX_METHODS.has(paymentMethod) && gateway === null) {
    return `Estamos devolvendo ${amount} para você por Pix. Se a devolução não sair sozinha, a equipe do SellBridge cuida dela.`;
  }
  return `Estamos devolvendo ${amount} para você${through(gateway)}.`;
}

/** Cancelled when the supplier may have posted it: the team checks before any money moves. */
export function heldForTeamSentence(amount: string): string {
  return `O envio foi cancelado quando o fornecedor já podia ter postado o produto. A equipe do SellBridge confere com ele e, se não foi postado, devolve ${amount} para você.`;
}

/** The sale was cancelled after the delivery: the team checks where the product is. */
function heldAfterDeliverySentence(amount: string): string {
  return `A venda foi cancelada depois da entrega. A equipe do SellBridge confere se o produto voltou para o fornecedor antes de decidir se devolve ${amount} para você.`;
}

function refusedRefundSentence(gateway: string | null, amount: string): string {
  if (gateway === null) {
    return `Não conseguimos devolver ${amount} automaticamente.`;
  }
  return `O ${gateway} não aceitou devolver ${amount}.`;
}

function withReason(reason: ShipmentPaymentRefundReason | null, sentence: string): string {
  if (reason === null) {
    return sentence;
  }
  return `${REASON_SENTENCES[reason]} ${sentence}`;
}

/**
 * What the reseller reads under the badge once the supplier payment goes back, or null while it
 * does not: why, how much, and who acts next.
 */
export function resellerRefundText(input: {
  badge: SupplierPaymentBadge;
  refund: RefundView | null;
  amountCents: number;
  /** The gateway the payment went through; Mercado Pago when not said. */
  provider?: keyof typeof GATEWAY_NAMES | null;
  /** Set when the team gives the money back by hand. */
  manualRefund?: ManualRefundView | null;
  /** How the reseller paid ("PIX", "CREDIT_CARD"…); null or omitted when unknown. */
  paymentMethod?: string | null;
  /** The parcel reached the buyer; false when omitted. */
  delivered?: boolean;
  now?: Date;
}): string | null {
  const { badge, refund } = input;
  const amount = formatCents(input.amountCents);
  const gateway = GATEWAY_NAMES[input.provider ?? "mercado_pago"];
  if (badge.kind === "refunded") {
    if (refund === null) {
      return gateway === null
        ? "O pagamento voltou para você."
        : `O pagamento voltou para você no ${gateway}.`;
    }
    return withReason(refund.reason, `Devolvemos ${amount} para você${through(gateway)}.`);
  }
  if (badge.kind === "held") {
    return input.delivered === true
      ? heldAfterDeliverySentence(amount)
      : heldForTeamSentence(amount);
  }
  if (badge.kind !== "refunding" || refund === null) {
    return null;
  }
  if (refund.failed && input.manualRefund != null) {
    return withReason(
      refund.reason,
      manualRefundSentence(input.manualRefund, amount, input.now ?? new Date()),
    );
  }
  if (refund.failed) {
    return withReason(
      refund.reason,
      `${refusedRefundSentence(gateway, amount)} Nossa equipe já foi avisada e vai falar com você.`,
    );
  }
  return withReason(
    refund.reason,
    refundUnderWaySentence({ amount, gateway, paymentMethod: input.paymentMethod ?? null }),
  );
}
