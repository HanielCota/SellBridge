import { findPayableShipment } from "@sellbridge/database/repositories";
import { notFoundError, rateLimitedError, validationError } from "@sellbridge/shared/errors";
import { database } from "@/lib/server/database";
import { createUploadLimiter } from "@/lib/server/upload-rate-limit";
import { payAsaasParcelByCard } from "./asaas-checkout.server";
import { receivingAccountsOf } from "./asaas.server";
import type { CardFormValues } from "./card-form";
import { loadResellerSupplierPayment } from "./supplier-payments.server";

/** A few tries to fix a typo, not a script testing stolen cards. */
const CARD_ATTEMPTS_PER_TEN_MINUTES = 5;
const TEN_MINUTES_IN_MS = 10 * 60_000;
const cardAttempts = createUploadLimiter({
  maxRequests: CARD_ATTEMPTS_PER_TEN_MINUTES,
  windowMilliseconds: TEN_MINUTES_IN_MS,
});

const NOT_OPEN_MESSAGE = "Clique em Pagar com cartão de novo para abrir o pagamento.";

/**
 * Pays the parcel with the card typed on SellBridge's form and returns the payment as the reseller
 * now sees it. Limited per account; never during a team visit.
 *
 * @throws When the team is visiting, the account tried too often, the parcel has no open card
 * payment, or the card is refused or not confirmed.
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
  if (!cardAttempts.take(input.tenantId)) {
    throw rateLimitedError(
      "Você tentou pagar com cartão muitas vezes em pouco tempo. Espere 10 minutos ou pague com Pix.",
    );
  }
  const payable = await findPayableShipment(database, input);
  if (payable === null) {
    throw notFoundError("Envio não encontrado.");
  }
  const payment = payable.payment;
  const accounts = await receivingAccountsOf(payable.supplierId);
  if (payment === null || payment.provider !== "asaas" || accounts.asaas === null) {
    throw validationError(NOT_OPEN_MESSAGE);
  }
  await payAsaasParcelByCard({
    tenantId: input.tenantId,
    account: accounts.asaas,
    payment,
    card: input.card,
  });
  return loadResellerSupplierPayment(input);
}
