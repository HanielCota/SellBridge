import { z } from "zod";
import { dataEnvelope, noInput } from "@/features/public-api/endpoint";
import {
  removePartnerWebhookSettings,
  savePartnerWebhookSettings,
} from "@/features/partner-webhooks/webhook-endpoint-settings.server";
import { defineDeveloperBodyEndpoint } from "../developer-endpoint.server";

const TAG = "Loja Pronta";
const URL_MAX_LENGTH = 2_048;

export const saveWebhookEndpointBodySchema = z.object({
  url: z
    .string()
    .trim()
    .max(URL_MAX_LENGTH)
    .pipe(z.url({ protocol: /^https?$/ })),
  /** Generates a new secret, returned once; the old one stops signing at once. */
  rotate: z.boolean().optional(),
});

export const saveDeveloperWebhookEndpoint = defineDeveloperBodyEndpoint({
  method: "PUT",
  path: "/webhook-endpoint",
  operationId: "saveWebhookEndpoint",
  tag: TAG,
  summary: "Definir o endereço que recebe os avisos da Loja Pronta",
  description:
    "Um endereço por chave, no domínio da Loja Pronta liberado na ponte. A chave de assinatura (`whsec_...`) só vem na criação ou com `rotate: true`; guarde-a cifrada. Os avisos são assinados com HMAC-SHA256 no cabeçalho `SellBridge-Signature`.",
  scope: "webhooks:manage",
  body: saveWebhookEndpointBodySchema,
  response: dataEnvelope(
    z.object({ url: z.string(), secret: z.string().nullable(), createdAt: z.iso.datetime() }),
  ),
  handle: async ({ caller, body, now }) => {
    const saved = await savePartnerWebhookSettings({
      developerApiKeyId: caller.developerApiKeyId,
      url: body.url,
      rotate: body.rotate === true,
      now,
    });
    return { data: { ...saved, createdAt: saved.createdAt.toISOString() } };
  },
});

export const deleteDeveloperWebhookEndpoint = defineDeveloperBodyEndpoint({
  method: "DELETE",
  path: "/webhook-endpoint",
  operationId: "deleteWebhookEndpoint",
  tag: TAG,
  summary: "Desligar os avisos da Loja Pronta",
  description: "Remove o endereço e os avisos ainda não entregues. Repetir é inofensivo.",
  scope: "webhooks:manage",
  body: noInput,
  response: dataEnvelope(z.object({ removed: z.boolean() })),
  handle: async ({ caller }) => ({
    data: { removed: await removePartnerWebhookSettings(caller.developerApiKeyId) },
  }),
});
