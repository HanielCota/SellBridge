import { PARTNER_ACCOUNT_OUTCOMES } from "@sellbridge/database/schema";
import { cpfSchema } from "@sellbridge/shared/cpf";
import { freeText } from "@sellbridge/shared/schemas";
import { z } from "zod";
import { dataEnvelope, noInput } from "@/features/public-api/endpoint";
import {
  linkPartnerAccount,
  partnerAccountStatus,
} from "@/features/partner-accounts/link-partner-account.server";
import { readPartnerAccountStatus } from "@/features/partner-accounts/partner-account-status.server";
import {
  recordStudentConsents,
  requireLinkedStudent,
  requirePartnerSubject,
} from "@/features/partner-accounts/partner-consents.server";
import { guardPartnerIdempotencyKey } from "@/features/partner-accounts/partner-idempotency.server";
import {
  defineDeveloperEndpoint,
  defineDeveloperBodyEndpoint,
  defineDeveloperParamsBodyEndpoint,
} from "../developer-endpoint.server";

const TAG = "Loja Pronta";
const SUBJECT_MAX_LENGTH = 128;
const EMAIL_MAX_LENGTH = 254;
const NAME_MIN_LENGTH = 2;
const NAME_MAX_LENGTH = 120;
const SHORT_TEXT_MAX_LENGTH = 128;
const AUTHORIZATION_TEXT_MAX_LENGTH = 1_000;
const USER_AGENT_MAX_LENGTH = 512;

const subjectSchema = z.string().trim().min(1).max(SUBJECT_MAX_LENGTH);
const subjectParams = z.object({ subject: subjectSchema });

export const createPartnerAccountBodySchema = z.object({
  subject: subjectSchema,
  email: z.string().trim().toLowerCase().max(EMAIL_MAX_LENGTH).pipe(z.email()),
  name: freeText().trim().min(NAME_MIN_LENGTH).max(NAME_MAX_LENGTH),
  cpf: cpfSchema.optional(),
  purchase: z
    .object({
      transaction: z.string().trim().min(1).max(SHORT_TEXT_MAX_LENGTH),
      productUcode: z.string().trim().min(1).max(SHORT_TEXT_MAX_LENGTH),
      purchasedAt: z.iso.datetime(),
    })
    .optional(),
});

const accountSchema = z.object({
  outcome: z.enum(PARTNER_ACCOUNT_OUTCOMES),
  organizationId: z.string().nullable(),
  supportTicketId: z.uuid().nullable(),
  ownerConfirmed: z.boolean(),
});

export const createDeveloperPartnerAccount = defineDeveloperBodyEndpoint({
  path: "/accounts",
  operationId: "createPartnerAccount",
  tag: TAG,
  summary: "Criar ou ligar a conta de uma aluna da Loja Pronta",
  description:
    "Na compra: liga a conta de revendedora que já tem o e-mail ou o CPF do titular, ou cria uma conta nova com o plano Essencial do benefício. E-mail de fornecedor ou da equipe vai para o suporte (`needs_support`). Responde 201 só quando cria; repetir com a mesma aluna devolve a mesma resposta.",
  scope: "accounts:link",
  body: createPartnerAccountBodySchema,
  response: dataEnvelope(accountSchema),
  statusOf: (response) => partnerAccountStatus(response.data),
  handle: async ({ caller, body, idempotencyKey, rawBody, now }) => {
    await requirePartnerSubject(body.subject, caller);
    await guardPartnerIdempotencyKey({
      developerApiKeyId: caller.developerApiKeyId,
      idempotencyKey,
      operation: "createPartnerAccount",
      scope: "",
      rawBody,
      now,
    });
    // Loaded on use: the sign-up and mailer it brings are heavy for the manual and the reads.
    const { partnerAccountSteps } =
      await import("@/features/partner-accounts/partner-account-steps.server");
    const account = await linkPartnerAccount(
      {
        subject: body.subject,
        email: body.email,
        name: body.name,
        cpf: body.cpf ?? null,
        developerApiKeyId: caller.developerApiKeyId,
      },
      partnerAccountSteps(caller),
    );
    // A pending link shows only that it is pending, until its owner confirms it.
    const organizationId = account.ownerConfirmed ? account.organizationId : null;
    return { data: { ...account, organizationId } };
  },
});

export const getDeveloperPartnerAccount = defineDeveloperEndpoint({
  path: "/accounts/{subject}",
  operationId: "getPartnerAccount",
  tag: TAG,
  summary: "Ver em que pé está a conta de uma aluna da Loja Pronta",
  scope: "accounts:link",
  params: subjectParams,
  query: noInput,
  response: dataEnvelope(
    z.object({
      outcome: z.enum(PARTNER_ACCOUNT_OUTCOMES),
      ownerConfirmed: z.boolean(),
      organizationId: z.string().nullable(),
      termsVersion: z.string().nullable(),
      publishAuthorizedAt: z.iso.datetime().nullable(),
      shopeeStore: z.object({ storeId: z.uuid(), shopId: z.string(), shopUrl: z.url() }).nullable(),
    }),
  ),
  handle: async ({ caller, params }) => {
    const status = await readPartnerAccountStatus(params.subject, caller);
    return {
      data: {
        ...status,
        publishAuthorizedAt: status.publishAuthorizedAt?.toISOString() ?? null,
      },
    };
  },
});

export const recordPartnerConsentsBodySchema = z.object({
  termsVersion: z.string().trim().min(1).max(SHORT_TEXT_MAX_LENGTH),
  publishAuthorization: z.object({
    text: freeText().trim().min(1).max(AUTHORIZATION_TEXT_MAX_LENGTH),
    textVersion: z.string().trim().min(1).max(SHORT_TEXT_MAX_LENGTH),
    acceptedAt: z.iso.datetime(),
    ip: z.union([z.ipv4(), z.ipv6()]),
    userAgent: freeText().trim().min(1).max(USER_AGENT_MAX_LENGTH),
  }),
});

export const recordDeveloperPartnerConsents = defineDeveloperParamsBodyEndpoint({
  path: "/accounts/{subject}/consents",
  operationId: "recordPartnerConsents",
  tag: TAG,
  summary: "Registrar o aceite dos termos e a autorização para publicar",
  description:
    "Guarda o aceite dos termos atuais do SellBridge e a autorização única para montar e publicar a loja, com o texto, a versão, a data, o IP e o aparelho. Repetir é inofensivo.",
  scope: "accounts:link",
  method: "POST",
  params: subjectParams,
  body: recordPartnerConsentsBodySchema,
  response: dataEnvelope(
    z.object({ termsVersion: z.string(), publishAuthorizedAt: z.iso.datetime() }),
  ),
  statusOf: () => 200,
  handle: async ({ caller, params, body, idempotencyKey, rawBody, now }) => {
    await requireLinkedStudent(params.subject, caller);
    await guardPartnerIdempotencyKey({
      developerApiKeyId: caller.developerApiKeyId,
      idempotencyKey,
      operation: "recordPartnerConsents",
      scope: params.subject,
      rawBody,
      now,
    });
    const recorded = await recordStudentConsents({
      subject: params.subject,
      caller,
      termsVersion: body.termsVersion,
      publishAuthorization: {
        ...body.publishAuthorization,
        acceptedAt: new Date(body.publishAuthorization.acceptedAt),
      },
      developerApiKeyId: caller.developerApiKeyId,
    });
    return {
      data: {
        termsVersion: recorded.termsVersion,
        publishAuthorizedAt: recorded.publishAuthorizedAt.toISOString(),
      },
    };
  },
});
