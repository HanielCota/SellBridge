import {
  markSupplierPaymentAccountError,
  type SupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import {
  createAsaasAccountClient,
  createAsaasPlatformClient,
  type AsaasAccountClient,
} from "./client.ts";
import { logger } from "@sellbridge/shared/logger";
import type { ParcelSplit } from "./charge-state.ts";
import type { AsaasContext } from "./context.ts";
import { isAsaasError, type AsaasHttpOptions } from "./http.ts";

export class AsaasAccountUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AsaasAccountUnavailableError";
  }
}

function httpOptions(context: AsaasContext): AsaasHttpOptions {
  return {
    baseUrl: context.settings.apiUrl,
    fetchImplementation: context.fetchImplementation ?? fetch,
  };
}

export function platformClient(context: AsaasContext) {
  return createAsaasPlatformClient(httpOptions(context), context.settings.apiKey);
}

/**
 * Who the split of this supplier's charges pays: SellBridge's fee for a subaccount, the supplier's
 * share for its own Asaas account (whose charges SellBridge's account issues).
 *
 * @throws {AsaasAccountUnavailableError} When an own account has no wallet.
 */
export function parcelSplitFor(
  context: AsaasContext,
  account: SupplierPaymentAccount,
): ParcelSplit {
  if (!account.ownAccount) {
    return { kind: "platform_fee", walletId: context.settings.walletId };
  }
  if (account.walletId === null) {
    throw new AsaasAccountUnavailableError(`Own Asaas account ${account.id} has no wallet`);
  }
  return { kind: "supplier_share", walletId: account.walletId };
}

/**
 * The client a supplier's charges, Pix codes, cards and refunds go through: the subaccount's own
 * key, or SellBridge's key for a supplier's own Asaas account, whose charges SellBridge issues.
 *
 * @throws {AsaasAccountUnavailableError} When the account has no usable key.
 */
export function supplierAccountClient(
  context: AsaasContext,
  account: SupplierPaymentAccount,
): AsaasAccountClient {
  if (account.provider !== "asaas" || account.status !== "connected") {
    throw new AsaasAccountUnavailableError(`Asaas account ${account.id} is not usable`);
  }
  if (account.ownAccount) {
    return createAsaasAccountClient(httpOptions(context), context.settings.apiKey);
  }
  if (account.accessTokenEnc === null) {
    throw new AsaasAccountUnavailableError(`Asaas account ${account.id} has no key`);
  }
  return createAsaasAccountClient(
    httpOptions(context),
    context.cipher.decrypt(account.accessTokenEnc),
  );
}

/** SellBridge's own key was refused: every own-account supplier is stuck, not this one only. */
function reportPlatformKeyRefused(account: SupplierPaymentAccount): never {
  logger.error("asaas.platform_key_refused", {
    reason:
      "O Asaas recusou a chave do SellBridge numa cobrança de fornecedor com conta própria. Confira ASAAS_API_KEY.",
    problemKey: "asaas.platform_key_refused",
    supplierId: account.supplierId,
  });
  throw new AsaasAccountUnavailableError(
    `Asaas refused SellBridge's key for account ${account.id}`,
  );
}

/**
 * Runs a call made with the supplier account's key. A refused key marks the account in error, so
 * the supplier and the team see it instead of every charge failing.
 *
 * @throws {AsaasAccountUnavailableError} When Asaas refuses the key.
 */
export async function withAsaasAccount<Result>(
  context: AsaasContext,
  account: SupplierPaymentAccount,
  call: (client: AsaasAccountClient) => Promise<Result>,
): Promise<Result> {
  const client = supplierAccountClient(context, account);
  try {
    return await call(client);
  } catch (error) {
    if (isAsaasError(error) && error.refusedCredentials && account.ownAccount) {
      reportPlatformKeyRefused(account);
    }
    if (isAsaasError(error) && error.refusedCredentials) {
      // Held money of this supplier can no longer be released or refunded from here.
      logger.error("asaas.account_key_refused", {
        reason:
          "O Asaas recusou a chave da conta de um fornecedor. Os pagamentos protegidos dele ficam parados até a conta ser ligada de novo.",
        problemKey: account.id,
        supplierId: account.supplierId,
      });
      await markSupplierPaymentAccountError(context.database, {
        accountId: account.id,
        lastError: "key_refused",
        refreshTokenEnc: null,
      });
      throw new AsaasAccountUnavailableError(`Asaas refused the key of account ${account.id}`);
    }
    throw error;
  }
}
