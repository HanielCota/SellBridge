import { createHmac } from "node:crypto";
import { httpOptions } from "./account-access.ts";
import { createAsaasAccountClient, type AsaasAccountClient } from "./client.ts";
import type { AsaasContext } from "./context.ts";
import { isAsaasError } from "./http.ts";

/** Why a supplier's own Asaas account was not connected. */
export type OwnAccountRefusal =
  /** Asaas refused the key: mistyped, deleted, disabled or expired. */
  | "key_refused"
  /** The key works, but Asaas answered 403: it lacks a permission SellBridge needs. */
  | "key_lacks_permission"
  /** The account belongs to another CPF or CNPJ than the supplier's on SellBridge. */
  | "other_document"
  /** The key is SellBridge's own account's. */
  | "platform_account"
  | "no_wallet";

export class OwnAsaasAccountRefusedError extends Error {
  readonly reason: OwnAccountRefusal;
  /** Digits of the account's CPF or CNPJ, when Asaas told it. */
  readonly accountDocument: string | null;

  constructor(reason: OwnAccountRefusal, accountDocument: string | null = null) {
    super(`Own Asaas account refused: ${reason}`);
    this.name = "OwnAsaasAccountRefusedError";
    this.reason = reason;
    this.accountDocument = accountDocument;
  }
}

export interface ConnectedOwnAccount {
  readonly walletId: string;
  /** Digits of the account's CPF or CNPJ; null when Asaas did not tell it. */
  readonly document: string | null;
  /** The company (or person) name Asaas has for the account. */
  readonly holderName: string | null;
}

const OWN_ACCOUNT_TOKEN_PREFIX = "own-account:";
/** Asaas refuses a webhook token with this (sandbox, 03/12/2026: "mais de 4 caracteres iguais"). */
const TOO_MANY_SAME_IN_A_ROW = /(.)\1{4}/;
/** A run of five equal hex digits is 1 in about a thousand tokens: ten tries never all fail. */
const MAX_TOKEN_TRIES = 10;

function signedSupplier(context: AsaasContext, supplierId: string, attempt: number): string {
  const suffix = attempt === 0 ? "" : `:${attempt}`;
  return createHmac("sha256", context.settings.webhookToken)
    .update(`${OWN_ACCOUNT_TOKEN_PREFIX}${supplierId}${suffix}`)
    .digest("hex");
}

/**
 * The token a supplier's own account sends with its notices. Each supplier gets its own, derived
 * from SellBridge's webhook token, so the token a supplier can read in its Asaas panel opens no
 * other supplier's notices. Always the same for a supplier, and always one Asaas accepts.
 *
 * @throws {Error} When no try gives a token Asaas accepts, which never happens in practice.
 */
export function ownAccountWebhookToken(context: AsaasContext, supplierId: string): string {
  for (let attempt = 0; attempt < MAX_TOKEN_TRIES; attempt += 1) {
    const token = signedSupplier(context, supplierId, attempt);
    if (!TOO_MANY_SAME_IN_A_ROW.test(token)) {
      return token;
    }
  }
  throw new Error(`No webhook token Asaas accepts for supplier ${supplierId}`);
}

function digitsOf(value: string | null | undefined): string | null {
  const digits = (value ?? "").replaceAll(/\D/g, "");
  return digits === "" ? null : digits;
}

async function readOwner(client: AsaasAccountClient) {
  try {
    return await client.commercialInfo();
  } catch (error) {
    if (isAsaasError(error) && error.refusedCredentials) {
      throw new OwnAsaasAccountRefusedError("key_refused");
    }
    if (isAsaasError(error) && error.status === 403) {
      throw new OwnAsaasAccountRefusedError("key_lacks_permission");
    }
    throw error;
  }
}

async function ensureWebhook(client: AsaasAccountClient, webhook: OwnAccountWebhook) {
  try {
    const urls = await client.webhookUrls();
    if (urls.includes(webhook.url)) {
      return;
    }
    await client.createWebhook(webhook);
  } catch (error) {
    if (isAsaasError(error) && error.status === 403) {
      throw new OwnAsaasAccountRefusedError("key_lacks_permission");
    }
    throw error;
  }
}

export interface OwnAccountWebhook {
  readonly url: string;
  readonly email: string;
  readonly authToken: string;
}

/**
 * Checks the key a supplier gave for the Asaas account its CNPJ already had, and sets up the
 * payment notices on it. Nothing is saved here: the caller keeps the key once this passes.
 *
 * @param input.knownDocuments The supplier's CPF or CNPJ as SellBridge knows it (digits); empty
 * when SellBridge has none, and then any account is taken.
 * @throws {OwnAsaasAccountRefusedError} When the key or its account cannot be used.
 * @throws {AsaasError} When Asaas cannot be reached or answers something unexpected.
 */
export async function connectOwnAsaasAccount(
  context: AsaasContext,
  input: { apiKey: string; knownDocuments: readonly string[]; webhook: OwnAccountWebhook },
): Promise<ConnectedOwnAccount> {
  const client = createAsaasAccountClient(httpOptions(context), input.apiKey);
  const owner = await readOwner(client);
  const document = digitsOf(owner.cpfCnpj);
  if (input.knownDocuments.length > 0 && !input.knownDocuments.includes(document ?? "")) {
    throw new OwnAsaasAccountRefusedError("other_document", document);
  }
  const walletId = await client.walletId();
  if (walletId === null) {
    throw new OwnAsaasAccountRefusedError("no_wallet", document);
  }
  if (walletId === context.settings.walletId) {
    throw new OwnAsaasAccountRefusedError("platform_account", document);
  }
  await ensureWebhook(client, input.webhook);
  return { walletId, document, holderName: owner.companyName ?? owner.name ?? null };
}
