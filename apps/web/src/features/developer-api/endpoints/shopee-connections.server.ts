import { z } from "zod";
import { dataEnvelope } from "@/features/public-api/endpoint";
import { requireLinkedStudent } from "@/features/partner-accounts/partner-consents.server";
import { guardPartnerIdempotencyKey } from "@/features/partner-accounts/partner-idempotency.server";
import { startPartnerShopeeConnection } from "@/features/partner-webhooks/shopee-connection.server";
import { defineDeveloperBodyEndpoint } from "../developer-endpoint.server";

const TAG = "Loja Pronta";
const SUBJECT_MAX_LENGTH = 128;
const URL_MAX_LENGTH = 2_048;

export const createShopeeConnectionBodySchema = z.object({
  subject: z.string().trim().min(1).max(SUBJECT_MAX_LENGTH),
  returnUrl: z
    .string()
    .trim()
    .max(URL_MAX_LENGTH)
    .pipe(z.url({ protocol: /^https?$/ })),
});

const responseSchema = z.union([
  z.object({
    status: z.literal("already_connected"),
    storeId: z.uuid(),
    shopUrl: z.url(),
  }),
  z.object({
    connectionId: z.uuid(),
    authorizationUrl: z.url(),
    expiresAt: z.iso.datetime(),
  }),
]);

export const createDeveloperShopeeConnection = defineDeveloperBodyEndpoint({
  path: "/shopee-connections",
  operationId: "createShopeeConnection",
  tag: TAG,
  summary: "Ligar a loja Shopee de uma aluna da Loja Pronta",
  description:
    "Devolve o endereço de autorização da Shopee (vale 15 minutos). Depois de autorizar, a Shopee volta ao SellBridge, que salva a loja e leva a aluna direto ao `returnUrl` com `connection` e `result=connected` ou `result=failed&reason=...`. Com a loja já ligada, responde 200 com `already_connected`.",
  scope: "stores:connect",
  body: createShopeeConnectionBodySchema,
  response: dataEnvelope(responseSchema),
  statusOf: (response) => ("status" in response.data ? 200 : 201),
  handle: async ({ caller, body, idempotencyKey, rawBody, now }) => {
    await requireLinkedStudent(body.subject, caller);
    await guardPartnerIdempotencyKey({
      developerApiKeyId: caller.developerApiKeyId,
      idempotencyKey,
      operation: "createShopeeConnection",
      scope: "",
      rawBody,
      now,
    });
    const started = await startPartnerShopeeConnection({
      subject: body.subject,
      returnUrl: body.returnUrl,
      developerApiKeyId: caller.developerApiKeyId,
      caller,
      now,
    });
    if ("status" in started) {
      return { data: started };
    }
    return { data: { ...started, expiresAt: started.expiresAt.toISOString() } };
  },
});
