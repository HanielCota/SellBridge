import { z } from "zod";

/**
 * Asaas answers, read from docs.asaas.com (15/11/2026). Objects keep only the fields SellBridge
 * uses: Asaas adds fields over time and an unknown one must never fail a read.
 */

const WEB_PROTOCOLS = new Set(["http:", "https:"]);

/** A link Asaas sends to open in the browser; any other scheme (javascript:, data:) is dropped. */
export const webLink = z
  .string()
  .transform((link) =>
    URL.canParse(link) && WEB_PROTOCOLS.has(new URL(link).protocol) ? link : null,
  );

export const asaasErrorResponseSchema = z.object({
  errors: z.array(z.object({ code: z.string().optional(), description: z.string().optional() })),
});

/**
 * Some refusals come as one top-level message instead of `errors` (sandbox, 01/12/2026: the
 * subaccount trial limit answered `{ message, code }`).
 */
export const asaasSingleErrorResponseSchema = z.object({
  code: z.string().min(1),
  message: z.string().optional(),
});

export const asaasCreatedAccountSchema = z.object({
  id: z.string().min(1),
  walletId: z.string().min(1),
  /** Returned once, on creation; Asaas does not show it again. */
  apiKey: z.string().min(1).nullish(),
});

export const asaasEscrowSettingsSchema = z.object({
  enabled: z.boolean(),
  daysToExpire: z.number().int(),
  isFeePayer: z.boolean().nullish(),
});

export const asaasEscrowSchema = z.object({
  id: z.string().min(1),
  /** `ACTIVE` while held, `DONE` once ended. */
  status: z.string(),
  expirationDate: z.string().nullish(),
  finishDate: z.string().nullish(),
  /** CHARGEBACK, EXPIRED, INSUFFICIENT_BALANCE, PAYMENT_REFUNDED, REQUESTED_BY_CUSTOMER... */
  finishReason: z.string().nullish(),
});

const asaasRefundSchema = z.object({
  status: z.string(),
  value: z.number().nullish(),
});

const asaasChargebackSchema = z.object({ status: z.string().nullish() });

const asaasSplitSchema = z.object({
  /** Names the share in a partial refund's `splitRefunds`. */
  id: z.string().nullish(),
  walletId: z.string(),
  fixedValue: z.number().nullish(),
  status: z.string().nullish(),
});

export const asaasPaymentSchema = z.object({
  id: z.string().min(1),
  status: z.string(),
  value: z.number(),
  netValue: z.number().nullish(),
  billingType: z.string().nullish(),
  externalReference: z.string().nullish(),
  invoiceUrl: webLink.nullish(),
  dueDate: z.string().nullish(),
  paymentDate: z.string().nullish(),
  confirmedDate: z.string().nullish(),
  deleted: z.boolean().nullish(),
  escrow: asaasEscrowSchema.nullish(),
  refunds: z.array(asaasRefundSchema).nullish(),
  chargeback: asaasChargebackSchema.nullish(),
  split: z.array(asaasSplitSchema).nullish(),
});
export type AsaasPayment = z.infer<typeof asaasPaymentSchema>;

export const asaasPaymentListSchema = z.object({
  hasMore: z.boolean(),
  data: z.array(asaasPaymentSchema),
});

/** A PNG in base64 stays well under this; anything larger is not a QR code. */
const MAX_QR_IMAGE_LENGTH = 200_000;
const MAX_PIX_COPY_CODE_LENGTH = 1_000;

/** `GET /v3/payments/{id}/pixQrCode`: the image and the "copia e cola" code of one charge. */
export const asaasPixQrCodeSchema = z.object({
  encodedImage: z
    .string()
    .min(1)
    .max(MAX_QR_IMAGE_LENGTH)
    .regex(/^[A-Za-z0-9+/=]+$/),
  payload: z.string().trim().min(1).max(MAX_PIX_COPY_CODE_LENGTH),
  expirationDate: z.string().nullish(),
});
export type AsaasPixQrCode = z.infer<typeof asaasPixQrCodeSchema>;

export const asaasPixKeySchema = z.object({ id: z.string().min(1), status: z.string().nullish() });

export const asaasCustomerSchema = z.object({ id: z.string().min(1) });
export const asaasCustomerListSchema = z.object({ data: z.array(asaasCustomerSchema) });

export const asaasDeletedSchema = z.object({ deleted: z.boolean(), id: z.string() });

/** Who an Asaas account belongs to, as its own key reads it (`GET /v3/myAccount/commercialInfo`). */
export const asaasCommercialInfoSchema = z.object({
  cpfCnpj: z.string().nullish(),
  name: z.string().nullish(),
  companyName: z.string().nullish(),
});

export const asaasWalletListSchema = z.object({
  data: z.array(z.object({ id: z.string().min(1) })),
});

export const asaasWebhookListSchema = z.object({
  data: z.array(z.object({ id: z.string().min(1), url: z.string().nullish() })),
});
export const asaasWebhookSchema = z.object({ id: z.string().min(1) });

export const asaasPendingDocumentListSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      status: z.string(),
      type: z.string().nullish(),
      /** The page where the account owner sends this document, when Asaas offers one. */
      onboardingUrl: webLink.nullish(),
    }),
  ),
});

export const asaasAccountStatusSchema = z.object({
  /** `APPROVED` once Asaas has approved the whole account. */
  general: z.string(),
  documentation: z.string().nullish(),
  commercialInfo: z.string().nullish(),
  bankAccountInfo: z.string().nullish(),
});

const feeValue = z.number().finite().nonnegative();

/**
 * An account's own fee table (`GET /v3/myAccount/fees/`, docs.asaas.com/reference/recuperar-taxas-da-conta),
 * read in the sandbox on 07/12/2026: values in reais, percentages in percent.
 */
export const asaasAccountFeesSchema = z.object({
  payment: z.object({
    pix: z.object({
      type: z.string().nullish(),
      fixedFeeValue: feeValue.nullish(),
      fixedFeeValueWithDiscount: feeValue.nullish(),
      discountExpiration: z.string().nullish(),
    }),
    creditCard: z.object({
      operationValue: feeValue,
      oneInstallmentPercentage: feeValue,
      discountOneInstallmentPercentage: feeValue.nullish(),
      hasValidDiscount: z.boolean().nullish(),
    }),
  }),
});
export type AsaasAccountFees = z.infer<typeof asaasAccountFeesSchema>;
