import { asaasRequest, type AsaasHttpOptions, type AsaasRequest } from "./http.ts";
import type { SupplierPayMethod } from "@sellbridge/shared/shipment-payments";
import { asaasValueFromCents } from "./money.ts";
import {
  asaasAccountStatusSchema,
  asaasAccountFeesSchema,
  asaasCommercialInfoSchema,
  asaasCreatedAccountSchema,
  asaasCustomerListSchema,
  asaasCustomerSchema,
  asaasDeletedSchema,
  asaasEscrowSchema,
  asaasEscrowSettingsSchema,
  asaasPaymentListSchema,
  asaasPaymentSchema,
  asaasPendingDocumentListSchema,
  asaasPixKeySchema,
  asaasPixQrCodeSchema,
  asaasWalletListSchema,
  asaasWebhookListSchema,
  asaasWebhookSchema,
  type AsaasPayment,
  type AsaasPixQrCode,
} from "./schemas.ts";

/** Payment and account-status events a supplier account sends to SellBridge's endpoint. */
export const ASAAS_WEBHOOK_EVENTS = [
  "PAYMENT_CREATED",
  "PAYMENT_AWAITING_RISK_ANALYSIS",
  "PAYMENT_APPROVED_BY_RISK_ANALYSIS",
  "PAYMENT_REPROVED_BY_RISK_ANALYSIS",
  "PAYMENT_CONFIRMED",
  "PAYMENT_RECEIVED",
  "PAYMENT_OVERDUE",
  "PAYMENT_DELETED",
  "PAYMENT_RESTORED",
  "PAYMENT_REFUNDED",
  "PAYMENT_PARTIALLY_REFUNDED",
  "PAYMENT_REFUND_IN_PROGRESS",
  "PAYMENT_CHARGEBACK_REQUESTED",
  "PAYMENT_CHARGEBACK_DISPUTE",
  "PAYMENT_AWAITING_CHARGEBACK_REVERSAL",
  "ACCOUNT_STATUS_DOCUMENT_APPROVED",
  "ACCOUNT_STATUS_DOCUMENT_REJECTED",
  "ACCOUNT_STATUS_DOCUMENT_PENDING",
  "ACCOUNT_STATUS_GENERAL_APPROVAL_APPROVED",
  "ACCOUNT_STATUS_GENERAL_APPROVAL_REJECTED",
  "ACCOUNT_STATUS_GENERAL_APPROVAL_PENDING",
  "ACCOUNT_STATUS_GENERAL_APPROVAL_AWAITING_APPROVAL",
] as const;

/** The supplier's data for its Asaas account (`POST /v3/accounts`). */
export interface AsaasNewAccount {
  readonly name: string;
  readonly email: string;
  /** Digits only. */
  readonly cpfCnpj: string;
  /** `YYYY-MM-DD`; only for a person (CPF). */
  readonly birthDate: string | null;
  /** MEI, LIMITED, INDIVIDUAL or ASSOCIATION; only for a company (CNPJ). */
  readonly companyType: string | null;
  readonly mobilePhone: string;
  readonly address: string;
  readonly addressNumber: string;
  readonly complement: string | null;
  readonly province: string;
  readonly postalCode: string;
  /** Monthly income or revenue, in cents. */
  readonly incomeValueCents: number;
}

/** Where the new account sends its events (created together with the account). */
export interface AsaasWebhookTarget {
  readonly url: string;
  /** Who Asaas warns when deliveries fail. */
  readonly email: string;
  /** 32 to 255 characters, sent back in the `asaas-access-token` header. */
  readonly authToken: string;
}

export interface AsaasCreatedAccount {
  readonly accountId: string;
  readonly walletId: string;
  /** The account's own key; null when Asaas did not return it. */
  readonly apiKey: string | null;
}

export interface AsaasNewCharge {
  readonly customerId: string;
  /**
   * The only way Asaas's page offers to pay this charge. Never UNDEFINED: that lets the payer
   * pick boleto there.
   */
  readonly payMethod: SupplierPayMethod;
  /** The products' price, in cents; the charge asks for it plus `payerFeeCents`. */
  readonly amountCents: number;
  /** The payment fee the reseller pays on top of the products, in cents. */
  readonly payerFeeCents: number;
  /** `YYYY-MM-DD`. */
  readonly dueDate: string;
  readonly description: string;
  /** SellBridge's id of the parcel payment: the only key for finding the charge again. */
  readonly externalReference: string;
  /** SellBridge's wallet and share, paid out by the split. */
  readonly platformWalletId: string;
  readonly platformFeeCents: number;
  /**
   * Where Asaas sends the payer after paying; null sends nowhere. Asaas refuses it unless the
   * issuing account has that site registered ("Não há nenhum domínio configurado em sua conta"),
   * which a supplier's own account does not.
   */
  readonly successUrl: string | null;
}

function webhookBody(webhook: AsaasWebhookTarget) {
  return {
    name: "SellBridge",
    url: webhook.url,
    email: webhook.email,
    enabled: true,
    interrupted: false,
    apiVersion: 3,
    authToken: webhook.authToken,
    sendType: "SEQUENTIALLY",
    events: [...ASAAS_WEBHOOK_EVENTS],
  };
}

function newAccountBody(account: AsaasNewAccount, webhook: AsaasWebhookTarget) {
  return {
    name: account.name,
    email: account.email,
    cpfCnpj: account.cpfCnpj,
    ...(account.birthDate === null ? {} : { birthDate: account.birthDate }),
    ...(account.companyType === null ? {} : { companyType: account.companyType }),
    mobilePhone: account.mobilePhone,
    address: account.address,
    addressNumber: account.addressNumber,
    ...(account.complement === null ? {} : { complement: account.complement }),
    province: account.province,
    postalCode: account.postalCode,
    incomeValue: asaasValueFromCents(account.incomeValueCents),
    // Asaas returns the payer only to the site registered on the account that issues the charge
    // (sandbox, 18/11/2026: "Não há nenhum domínio configurado em sua conta"): SellBridge's.
    site: new URL(webhook.url).origin,
    webhooks: [webhookBody(webhook)],
  };
}

function newChargeBody(charge: AsaasNewCharge) {
  const split =
    charge.platformFeeCents === 0
      ? []
      : [
          {
            walletId: charge.platformWalletId,
            fixedValue: asaasValueFromCents(charge.platformFeeCents),
          },
        ];
  return {
    customer: charge.customerId,
    // Asaas's page then offers only this method; a card charge without installmentCount is paid
    // in full (sandbox, 18/11/2026).
    billingType: charge.payMethod,
    value: asaasValueFromCents(charge.amountCents + charge.payerFeeCents),
    dueDate: charge.dueDate,
    description: charge.description,
    externalReference: charge.externalReference,
    split,
    ...(charge.successUrl === null
      ? {}
      : { callback: { successUrl: charge.successUrl, autoRedirect: true } }),
  };
}

/** Calls made with SellBridge's own key: opening supplier accounts, protecting them and releasing. */
export function createAsaasPlatformClient(http: AsaasHttpOptions, apiKey: string) {
  return {
    async createAccount(
      account: AsaasNewAccount,
      webhook: AsaasWebhookTarget,
    ): Promise<AsaasCreatedAccount> {
      const created = await asaasRequest(http, {
        apiKey,
        path: "/accounts",
        method: "POST",
        body: newAccountBody(account, webhook),
        schema: asaasCreatedAccountSchema,
      });
      return { accountId: created.id, walletId: created.walletId, apiKey: created.apiKey ?? null };
    },

    /**
     * Ends a supplier account's guarantee and frees the money to it. Final: never sent twice.
     * Only SellBridge's key may end it; the supplier's own key gets 404 (sandbox, 18/11/2026).
     */
    async releaseEscrow(escrowId: string): Promise<AsaasPayment> {
      return asaasRequest(http, {
        apiKey,
        path: `/escrow/${encodeURIComponent(escrowId)}/finish`,
        method: "POST",
        schema: asaasPaymentSchema,
      });
    },

    /** Holds every payment the account receives from now on, with the account paying the fee. */
    async protectAccount(accountId: string, daysToExpire: number) {
      return asaasRequest(http, {
        apiKey,
        path: `/accounts/${encodeURIComponent(accountId)}/escrow`,
        method: "POST",
        body: { enabled: true, daysToExpire, isFeePayer: true },
        schema: asaasEscrowSettingsSchema,
      });
    },
  };
}

/** One call with the supplier account's key. */
type AccountCall = <Result>(request: AsaasRequest<Result>) => Promise<Result>;

function paymentPath(paymentId: string, suffix = ""): string {
  return `/payments/${encodeURIComponent(paymentId)}${suffix}`;
}

function customerCalls(call: AccountCall) {
  return {
    async findCustomerId(externalReference: string): Promise<string | null> {
      const query = new URLSearchParams({ externalReference, limit: "1" }).toString();
      const list = await call({ path: `/customers?${query}`, schema: asaasCustomerListSchema });
      return list.data[0]?.id ?? null;
    },

    async createCustomer(customer: {
      name: string;
      cpfCnpj: string;
      externalReference: string;
    }): Promise<string> {
      const created = await call({
        path: "/customers",
        method: "POST",
        body: { ...customer, notificationDisabled: true },
        schema: asaasCustomerSchema,
      });
      return created.id;
    },
  };
}

function chargeCalls(call: AccountCall) {
  return {
    /** Every charge carrying the reference: there should be at most one. */
    async findCharges(externalReference: string): Promise<AsaasPayment[]> {
      const query = new URLSearchParams({ externalReference, limit: "100" }).toString();
      const list = await call({ path: `/payments?${query}`, schema: asaasPaymentListSchema });
      return list.data;
    },

    async createCharge(charge: AsaasNewCharge): Promise<AsaasPayment> {
      return call({
        path: "/payments",
        method: "POST",
        body: newChargeBody(charge),
        schema: asaasPaymentSchema,
      });
    },

    async getCharge(paymentId: string): Promise<AsaasPayment> {
      return call({ path: paymentPath(paymentId), schema: asaasPaymentSchema });
    },

    /** Removes an unpaid charge. Removing never refunds money already paid. */
    async deleteCharge(paymentId: string): Promise<boolean> {
      const result = await call({
        path: paymentPath(paymentId),
        method: "DELETE",
        schema: asaasDeletedSchema,
      });
      return result.deleted;
    },
  };
}

/** The card as the payer typed it. Never stored or logged: it only passes through to Asaas. */
export interface AsaasCreditCard {
  readonly holderName: string;
  /** Digits only. */
  readonly number: string;
  /** Two digits, "01" to "12". */
  readonly expiryMonth: string;
  /** Four digits. */
  readonly expiryYear: string;
  /** Three or four digits. */
  readonly securityCode: string;
}

/** Who holds the card, as Asaas asks for its risk check. */
export interface AsaasCardHolder {
  readonly name: string;
  readonly email: string;
  /** Digits only. */
  readonly cpfCnpj: string;
  /** Digits only. */
  readonly postalCode: string;
  readonly addressNumber: string;
  /** Digits with area code. */
  readonly phone: string;
}

function cardPaymentBody(card: AsaasCreditCard, holder: AsaasCardHolder) {
  return {
    creditCard: {
      holderName: card.holderName,
      number: card.number,
      expiryMonth: card.expiryMonth,
      expiryYear: card.expiryYear,
      ccv: card.securityCode,
    },
    creditCardHolderInfo: {
      name: holder.name,
      email: holder.email,
      cpfCnpj: holder.cpfCnpj,
      postalCode: holder.postalCode,
      addressNumber: holder.addressNumber,
      phone: holder.phone,
    },
  };
}

function cardCalls(call: AccountCall) {
  return {
    /**
     * Pays an open card charge at once (`POST /v3/payments/{id}/payWithCreditCard`). Not
     * idempotent: after a timeout the charge is read back, never paid again blindly.
     */
    async payWithCreditCard(
      paymentId: string,
      card: AsaasCreditCard,
      holder: AsaasCardHolder,
    ): Promise<AsaasPayment> {
      return call({
        path: paymentPath(paymentId, "/payWithCreditCard"),
        method: "POST",
        body: cardPaymentBody(card, holder),
        schema: asaasPaymentSchema,
      });
    },
  };
}

function pixCalls(call: AccountCall) {
  return {
    /** The QR code and the "copia e cola" code of a Pix charge; the request carries no body. */
    async getPixQrCode(paymentId: string): Promise<AsaasPixQrCode> {
      return call({ path: paymentPath(paymentId, "/pixQrCode"), schema: asaasPixQrCodeSchema });
    },

    /**
     * Gives the account a random Pix key: Asaas generates no QR code for an account without one
     * ("Você não possui uma chave Pix cadastrada", sandbox, 28/11/2026).
     */
    async createRandomPixKey(): Promise<void> {
      await call({
        path: "/pix/addressKeys",
        method: "POST",
        body: { type: "EVP" },
        schema: asaasPixKeySchema,
      });
    },
  };
}

function heldMoneyCalls(call: AccountCall) {
  return {
    async getChargeEscrow(paymentId: string) {
      return call({ path: paymentPath(paymentId, "/escrow"), schema: asaasEscrowSchema });
    },

    /**
     * Gives part of the payment back to the payer. `platformSplit` takes that much of it from
     * SellBridge's split share; the rest comes out of the account's own share
     * (docs.asaas.com/reference/estornar-cobranca, `splitRefunds`).
     */
    async refundChargePart(
      paymentId: string,
      input: {
        valueCents: number;
        description: string;
        platformSplit: { id: string; valueCents: number } | null;
      },
    ): Promise<AsaasPayment> {
      const splitRefunds =
        input.platformSplit === null || input.platformSplit.valueCents === 0
          ? undefined
          : [
              {
                id: input.platformSplit.id,
                value: asaasValueFromCents(input.platformSplit.valueCents),
              },
            ];
      return call({
        path: paymentPath(paymentId, "/refund"),
        method: "POST",
        body: {
          value: asaasValueFromCents(input.valueCents),
          description: input.description,
          ...(splitRefunds === undefined ? {} : { splitRefunds }),
        },
        schema: asaasPaymentSchema,
      });
    },

    /** Gives the whole payment back to the payer; the split shares are refunded with it. */
    async refundCharge(paymentId: string, description: string): Promise<AsaasPayment> {
      return call({
        path: paymentPath(paymentId, "/refund"),
        method: "POST",
        body: { description },
        schema: asaasPaymentSchema,
      });
    },
  };
}

function accountReviewCalls(call: AccountCall) {
  return {
    async pendingDocuments() {
      const list = await call({
        path: "/myAccount/documents",
        schema: asaasPendingDocumentListSchema,
      });
      return list.data;
    },

    async accountStatus() {
      return call({ path: "/myAccount/status", schema: asaasAccountStatusSchema });
    },

    /** The account's own fee table: what Asaas takes from each payment it receives. */
    async accountFees() {
      return call({ path: "/myAccount/fees/", schema: asaasAccountFeesSchema });
    },
  };
}

/** What connecting a supplier's own Asaas account reads and sets up with the key it gave. */
function ownAccountSetupCalls(call: AccountCall) {
  return {
    async commercialInfo() {
      return call({ path: "/myAccount/commercialInfo", schema: asaasCommercialInfoSchema });
    },

    /** The account's own wallet; an account has exactly one. */
    async walletId(): Promise<string | null> {
      const list = await call({ path: "/wallets", schema: asaasWalletListSchema });
      return list.data[0]?.id ?? null;
    },

    async webhookUrls(): Promise<string[]> {
      const list = await call({ path: "/webhooks", schema: asaasWebhookListSchema });
      return list.data.flatMap((webhook) => (webhook.url == null ? [] : [webhook.url]));
    },

    async createWebhook(webhook: AsaasWebhookTarget): Promise<void> {
      await call({
        path: "/webhooks",
        method: "POST",
        body: webhookBody(webhook),
        schema: asaasWebhookSchema,
      });
    },
  };
}

/** Calls made with a supplier account's own key: its customers, charges and held money. */
export function createAsaasAccountClient(http: AsaasHttpOptions, apiKey: string) {
  const call: AccountCall = async (request) => asaasRequest(http, { ...request, apiKey });
  return {
    ...customerCalls(call),
    ...chargeCalls(call),
    ...pixCalls(call),
    ...cardCalls(call),
    ...heldMoneyCalls(call),
    ...accountReviewCalls(call),
    ...ownAccountSetupCalls(call),
  };
}

export type AsaasPlatformClient = ReturnType<typeof createAsaasPlatformClient>;
export type AsaasAccountClient = ReturnType<typeof createAsaasAccountClient>;
