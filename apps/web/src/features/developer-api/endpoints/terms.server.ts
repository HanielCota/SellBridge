import { TERMS_VERSION } from "@sellbridge/shared/terms";
import { z } from "zod";
import { dataEnvelope, noInput } from "@/features/public-api/endpoint";
import { environment } from "@/lib/server/environment";
import { defineDeveloperEndpoint } from "../developer-endpoint.server";

export const getDeveloperCurrentTerms = defineDeveloperEndpoint({
  path: "/terms/current",
  operationId: "getCurrentTerms",
  tag: "Loja Pronta",
  summary: "Ver a versão atual dos termos do SellBridge",
  description: "A versão que `POST /accounts/{subject}/consents` aceita e o endereço para mostrar.",
  scope: "accounts:link",
  params: noInput,
  query: noInput,
  response: dataEnvelope(z.object({ version: z.string(), url: z.url() })),
  handle: async () => ({
    data: { version: TERMS_VERSION, url: new URL("/termos", environment.APP_URL).href },
  }),
});
