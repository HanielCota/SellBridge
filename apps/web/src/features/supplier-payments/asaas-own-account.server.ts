import {
  findSupplierKnownDocuments,
  findSupplierPaymentAccount,
  saveOwnAsaasAccount,
} from "@sellbridge/database/repositories";
import {
  ASAAS_SANDBOX_API_URL,
  connectOwnAsaasAccount,
  isAsaasError,
  ownAccountWebhookToken,
  OwnAsaasAccountRefusedError,
  type AsaasContext,
  type OwnAccountRefusal,
} from "@sellbridge/payments/asaas";
import { conflictError, validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import {
  asaasContext,
  asaasNoticeEmail,
  asaasWebhookUrl,
  ownAsaasAccountsEnabled,
} from "./asaas.server";
import { paymentAccountOwnerRefusal, type PaymentAccountActor } from "./mercado-pago-connection";
import { API_KEY_WHERE, apiKeyFormatProblem, shownDocument } from "./own-asaas-account";

const OPTION_OFF =
  "Receber pela sua própria conta do Asaas ainda não está disponível. Fale com a nossa equipe.";
const SUBACCOUNT_OPEN =
  "Sua conta no Asaas já foi aberta pelo SellBridge e recebe por ela. Não dá para trocar por outra conta.";
const ASAAS_DOWN = "Não conseguimos falar com o Asaas agora. Tente de novo em alguns minutos.";
const NO_NOTICE_EMAIL =
  "O SellBridge ainda não está pronto para conectar contas do Asaas. Nossa equipe já foi avisada.";

/** The query parameter naming the supplier on the notices of its own Asaas account. */
export const OWN_ACCOUNT_NOTICE_PARAMETER = "fornecedor";

/** Where the supplier's own Asaas account sends its payment notices. */
export function ownAccountWebhookUrl(supplierId: string): string {
  const url = new URL(asaasWebhookUrl());
  url.searchParams.set(OWN_ACCOUNT_NOTICE_PARAMETER, supplierId);
  return url.toString();
}

function isSandbox(context: AsaasContext): boolean {
  return context.settings.apiUrl.startsWith(ASAAS_SANDBOX_API_URL);
}

function refusalMessage(error: OwnAsaasAccountRefusedError): string {
  const messages: Record<OwnAccountRefusal, string> = {
    key_refused: `O Asaas não aceitou essa chave. Confira se copiou a chave inteira, ou gere outra. ${API_KEY_WHERE}`,
    key_lacks_permission: `Essa chave não tem as permissões que o SellBridge precisa. Gere uma chave nova sem mudar as permissões. ${API_KEY_WHERE}`,
    other_document: `Essa chave é da conta do Asaas de outro CNPJ${
      error.accountDocument === null ? "" : ` (${shownDocument(error.accountDocument)})`
    }, diferente do seu cadastro no SellBridge. Use a chave da conta do seu CNPJ.`,
    platform_account: `Essa chave é da conta do SellBridge, não da sua. ${API_KEY_WHERE}`,
    no_wallet:
      "O Asaas não informou a carteira dessa conta. Tente de novo em alguns minutos; se continuar, fale com a nossa equipe.",
  };
  return messages[error.reason];
}

async function refuseOverSubaccount(context: AsaasContext, supplierId: string): Promise<void> {
  const current = await findSupplierPaymentAccount(context.database, {
    supplierId,
    provider: "asaas",
  });
  if (current !== null && !current.ownAccount && current.accessTokenEnc !== null) {
    throw conflictError(SUBACCOUNT_OPEN);
  }
}

async function checkWithAsaas(
  context: AsaasContext,
  input: { supplierId: string; apiKey: string },
) {
  const email = asaasNoticeEmail();
  if (email === null) {
    logger.error("asaas.own_account_without_notice_email", {
      reason: "Conectar a conta própria do Asaas precisa de ADMIN_EMAILS para os avisos do Asaas.",
      problemKey: "asaas.own_account_without_notice_email",
    });
    throw validationError(NO_NOTICE_EMAIL);
  }
  try {
    return await connectOwnAsaasAccount(context, {
      apiKey: input.apiKey,
      knownDocuments: await findSupplierKnownDocuments(context.database, input.supplierId),
      webhook: {
        url: ownAccountWebhookUrl(input.supplierId),
        email,
        authToken: ownAccountWebhookToken(context, input.supplierId),
      },
    });
  } catch (error) {
    if (error instanceof OwnAsaasAccountRefusedError) {
      logger.info("asaas.own_account_refused", {
        supplierId: input.supplierId,
        reason: error.reason,
      });
      throw validationError(refusalMessage(error));
    }
    if (isAsaasError(error)) {
      logger.warn("asaas.own_account_unchecked", { supplierId: input.supplierId, error });
      throw validationError(ASAAS_DOWN);
    }
    throw error;
  }
}

/**
 * Connects the Asaas account the supplier's CNPJ already had, with a key the supplier created
 * there. The key is checked with Asaas first (it works, the account is the supplier's, and the
 * payment notices are set up), and only then kept, encrypted. Only the supplier itself, and never
 * over a subaccount SellBridge opened.
 */
export async function connectSupplierOwnAsaasAccount(input: {
  supplierId: string;
  userId: string;
  actor: PaymentAccountActor;
  apiKey: string;
}): Promise<{ holderName: string | null; document: string | null }> {
  const refusal = paymentAccountOwnerRefusal(input.actor);
  if (refusal !== null) {
    throw validationError(refusal.replaceAll("conta Mercado Pago", "conta de recebimento"));
  }
  const context = asaasContext();
  if (context === null || !ownAsaasAccountsEnabled()) {
    throw validationError(OPTION_OFF);
  }
  const formatProblem = apiKeyFormatProblem(input.apiKey, isSandbox(context));
  if (formatProblem !== null) {
    throw validationError(formatProblem);
  }
  await refuseOverSubaccount(context, input.supplierId);
  const apiKey = input.apiKey.trim();
  const connected = await checkWithAsaas(context, { supplierId: input.supplierId, apiKey });
  await saveOwnAsaasAccount(context.database, {
    supplierId: input.supplierId,
    userId: input.userId,
    accessTokenEnc: context.cipher.encrypt(apiKey),
    walletId: connected.walletId,
  });
  logger.info("asaas.own_account_connected", { supplierId: input.supplierId });
  return { holderName: connected.holderName, document: connected.document };
}

export interface OwnAsaasAccountView {
  readonly connected: boolean;
  readonly walletId: string | null;
  readonly connectedAt: Date | null;
  /** Why SellBridge stopped charging through it, in the team's words; null while it works. */
  readonly problem: string | null;
}

/** The supplier's own Asaas account for the team, or null when it receives otherwise. */
export async function loadOwnAsaasAccountView(
  supplierId: string,
): Promise<OwnAsaasAccountView | null> {
  const context = asaasContext();
  if (context === null) {
    return null;
  }
  const account = await findSupplierPaymentAccount(context.database, {
    supplierId,
    provider: "asaas",
  });
  if (account === null || !account.ownAccount) {
    return null;
  }
  return {
    connected: account.status === "connected",
    walletId: account.walletId,
    connectedAt: account.connectedAt,
    problem: account.lastError,
  };
}
