import {
  decideOwnAsaasWallet,
  findShipmentPaymentById,
  findSupplierPaymentAccount,
  saveOwnAsaasAccount,
} from "@sellbridge/database/repositories";
import { syncAsaasCharge } from "@sellbridge/payments/asaas";
import { conflictError, validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { z } from "zod";
import { asaasContext, ownAsaasAccountsEnabled } from "./asaas.server";
import { paymentAccountOwnerRefusal, type PaymentAccountActor } from "./mercado-pago-connection";
import { readOwnWalletId } from "./own-asaas-account";

const OPTION_OFF =
  "Receber por uma conta própria no Asaas ainda não está disponível. Fale com a nossa equipe.";
const SUBACCOUNT_OPEN =
  "Sua conta no Asaas já foi aberta pelo SellBridge e recebe por ela. Não dá para trocar por outra conta.";

/**
 * Saves the wallet of the supplier's own Asaas account, for a CNPJ that already had one. The
 * wallet waits for the team, which checks with Asaas that it is the supplier's before approving.
 * Only the supplier itself, and never over a subaccount SellBridge opened.
 */
export async function saveSupplierOwnAsaasWallet(input: {
  supplierId: string;
  userId: string;
  actor: PaymentAccountActor;
  walletId: string;
}): Promise<{ walletId: string }> {
  const refusal = paymentAccountOwnerRefusal(input.actor);
  if (refusal !== null) {
    throw validationError(refusal.replaceAll("conta Mercado Pago", "conta de recebimento"));
  }
  const context = asaasContext();
  if (context === null || !ownAsaasAccountsEnabled()) {
    throw validationError(OPTION_OFF);
  }
  const read = readOwnWalletId(input.walletId, context.settings.walletId);
  if ("problem" in read) {
    throw validationError(read.problem);
  }
  const current = await findSupplierPaymentAccount(context.database, {
    supplierId: input.supplierId,
    provider: "asaas",
  });
  if (current !== null && !current.ownAccount && current.accessTokenEnc !== null) {
    throw conflictError(SUBACCOUNT_OPEN);
  }
  await saveOwnAsaasAccount(context.database, {
    supplierId: input.supplierId,
    userId: input.userId,
    walletId: read.walletId,
  });
  logger.error("asaas.own_wallet_to_check", {
    reason:
      "Um fornecedor informou o Wallet ID da conta própria dele no Asaas. Confirme com o Asaas que a carteira é desse CNPJ e está na lista de carteiras autorizadas, e aprove em Fornecedores.",
    problemKey: `asaas.own_wallet:${input.supplierId}`,
    supplierId: input.supplierId,
  });
  return { walletId: read.walletId };
}

/**
 * The team's answer on a supplier's own Asaas wallet, for the wallet it looked at.
 *
 * @throws When the supplier changed the wallet meanwhile: the new one needs its own check.
 */
export async function decideSupplierOwnAsaasWallet(input: {
  supplierId: string;
  walletId: string;
  approved: boolean;
  staffUserId: string;
}): Promise<{ approved: boolean }> {
  const context = asaasContext();
  if (context === null) {
    throw validationError("O Asaas não está configurado neste servidor.");
  }
  const decided = await decideOwnAsaasWallet(context.database, input);
  if (!decided) {
    throw conflictError(
      "O fornecedor trocou o Wallet ID enquanto você conferia. Recarregue a página e confira o novo.",
    );
  }
  logger.info("asaas.own_wallet_decided", {
    supplierId: input.supplierId,
    approved: input.approved,
    staffUserId: input.staffUserId,
  });
  return { approved: input.approved };
}

export interface OwnAsaasWalletReview {
  readonly walletId: string;
  readonly reviewStatus: string | null;
}

/** The supplier's own Asaas wallet for the team's check, or null when it receives otherwise. */
export async function loadOwnAsaasWalletReview(
  supplierId: string,
): Promise<OwnAsaasWalletReview | null> {
  const context = asaasContext();
  if (context === null) {
    return null;
  }
  const account = await findSupplierPaymentAccount(context.database, {
    supplierId,
    provider: "asaas",
  });
  if (account === null || !account.ownAccount || account.walletId === null) {
    return null;
  }
  return { walletId: account.walletId, reviewStatus: account.reviewStatus };
}

const shipmentPaymentReference = z.uuid();

/**
 * A notice from SellBridge's own Asaas account about a parcel charge it issued for a supplier's
 * own account: the charge is read back and recorded.
 *
 * @returns Whether the notice was about such a charge.
 */
export async function syncOwnAccountCharge(input: {
  chargeId: string;
  externalReference: string;
}): Promise<boolean> {
  const context = asaasContext();
  const reference = shipmentPaymentReference.safeParse(input.externalReference);
  if (context === null || !reference.success) {
    return false;
  }
  const payment = await findShipmentPaymentById(context.database, reference.data);
  if (payment?.provider !== "asaas") {
    return false;
  }
  const account = await findSupplierPaymentAccount(context.database, {
    supplierId: payment.supplierId,
    provider: "asaas",
  });
  if (account?.ownAccount !== true) {
    return false;
  }
  await syncAsaasCharge(context, { account, chargeId: input.chargeId });
  return true;
}
