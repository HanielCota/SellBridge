import { findPayableShipment } from "@sellbridge/database/repositories";
import { notFoundError, rateLimitedError, validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import type { RateLimitRule } from "@sellbridge/shared/redis-rate-limit-store";
import { database } from "@/lib/server/database";
import { claimCardAttempt, releaseCardAttempt, sharedRateLimitStore } from "@/lib/server/queues";
import { cardHolderOf, cardRefusalMessage, payAsaasParcelByCard } from "./asaas-checkout.server";
import { isAsaasUsable, receivingAccountsOf } from "./asaas.server";
import type { CardFormValues } from "./card-form";
import { checkoutRefusal, loadResellerSupplierPayment } from "./supplier-payments.server";

const TEN_MINUTES_IN_SECONDS = 10 * 60;
const ONE_DAY_IN_SECONDS = 24 * 60 * 60;

/** A few tries to fix a typo, never a script testing stolen cards. Kept in Redis across restarts. */
export const CARD_ATTEMPT_RULES = {
  tenantShort: { window: TEN_MINUTES_IN_SECONDS, max: 5 },
  tenantDaily: { window: ONE_DAY_IN_SECONDS, max: 20 },
  parcelDaily: { window: ONE_DAY_IN_SECONDS, max: 6 },
} as const satisfies Record<string, RateLimitRule>;

const cardAttemptCounters = sharedRateLimitStore("card-payment");

const TOO_MANY_MESSAGE =
  "Você tentou pagar com cartão muitas vezes. Espere um pouco ou pague com Pix.";
const UNCHECKED_MESSAGE =
  "Não conseguimos conferir o pagamento agora. Tente de novo em alguns minutos.";
const NOT_OPEN_MESSAGE = "Clique em Pagar com cartão de novo para abrir o pagamento.";
const IN_FLIGHT_MESSAGE =
  "Já tem um pagamento com cartão em andamento neste pedido. Espere alguns minutos e confira o pedido antes de tentar de novo.";
const ALREADY_PAID_MESSAGE = "Este envio já foi pago ou está em análise.";

/** Counts the attempt against every limit; refuses when any is spent or Redis cannot count. */
async function consumeCardLimits(tenantId: string, shipmentId: string) {
  try {
    return await Promise.all([
      cardAttemptCounters.consume(`tenant:${tenantId}:short`, CARD_ATTEMPT_RULES.tenantShort),
      cardAttemptCounters.consume(`tenant:${tenantId}:daily`, CARD_ATTEMPT_RULES.tenantDaily),
      cardAttemptCounters.consume(`parcel:${shipmentId}:daily`, CARD_ATTEMPT_RULES.parcelDaily),
    ]);
  } catch (error) {
    // A card is never charged without the limit: Redis down refuses the attempt.
    logger.warn("card_payment.limit_unavailable", { error });
    throw validationError(UNCHECKED_MESSAGE);
  }
}

async function countCardAttempt(tenantId: string, shipmentId: string): Promise<void> {
  const decisions = await consumeCardLimits(tenantId, shipmentId);
  if (decisions.some((decision) => !decision.allowed)) {
    throw rateLimitedError(TOO_MANY_MESSAGE);
  }
}

/** The parcel and its open card payment, refused when it cannot be paid here now. */
async function payableForCard(tenantId: string, shipmentId: string) {
  const payable = await findPayableShipment(database, { tenantId, shipmentId });
  if (payable === null) {
    throw notFoundError("Envio não encontrado.");
  }
  const accounts = await receivingAccountsOf(payable.supplierId);
  // Only an account SellBridge may charge through now: the switches, not just a stored account.
  const refusal = checkoutRefusal(payable, isAsaasUsable(accounts.asaas));
  if (refusal !== null) {
    throw validationError(refusal);
  }
  const payment = payable.payment;
  if (payment?.status === "approved" || payment?.status === "in_process") {
    throw validationError(ALREADY_PAID_MESSAGE);
  }
  if (payment === null || payment.provider !== "asaas" || accounts.asaas === null) {
    throw validationError(NOT_OPEN_MESSAGE);
  }
  return { payment, account: accounts.asaas };
}

/**
 * Pays the parcel with the card typed on SellBridge's form and returns the payment as the reseller
 * now sees it. One attempt per parcel at a time; an attempt whose outcome is unknown keeps the
 * parcel held, so a second card is never charged while the first may have gone through.
 *
 * @throws When the team is visiting, the limits are spent, the parcel cannot be paid here, another
 * attempt is running, or the card was not charged.
 */
export async function payParcelByCard(input: {
  tenantId: string;
  shipmentId: string;
  card: CardFormValues;
  impersonatedBy: string | null;
}) {
  if (input.impersonatedBy !== null) {
    throw validationError("Durante a visita da equipe não dá para pagar o fornecedor.");
  }
  const { payment, account } = await payableForCard(input.tenantId, input.shipmentId);
  const holder = await cardHolderOf(input.tenantId, input.card);
  await countCardAttempt(input.tenantId, input.shipmentId);
  if (!(await claimCardAttempt(payment.id))) {
    throw validationError(IN_FLIGHT_MESSAGE);
  }
  // From here an error keeps the parcel held: the card may have reached the payment.
  const outcome = await payAsaasParcelByCard({ account, payment, card: input.card, holder });
  const refusal = cardRefusalMessage(outcome);
  if (outcome.kind === "refused" || outcome.kind === "not_open") {
    await releaseCardAttempt(payment.id);
  }
  if (refusal !== null) {
    throw validationError(refusal);
  }
  // Only the ids go on: the card stops at the payment call.
  return loadResellerSupplierPayment({ tenantId: input.tenantId, shipmentId: input.shipmentId });
}
