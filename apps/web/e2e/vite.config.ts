import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig, type Plugin } from "vite";
import { encodeMockAuthorizationCode } from "@sellbridge/marketplaces/testing";
import { isStoreNameTaken } from "@sellbridge/database/repositories";
import { oauthStates } from "@sellbridge/database/schema";
import { eq } from "drizzle-orm";
import base from "../vite.config.ts";
import { e2eDatabase } from "./database.ts";
import {
  E2E_MERCADO_PAGO_ENV,
  MERCADO_PAGO_FIXTURE_PREFIX,
  mercadoPagoFixture,
} from "./mercado-pago.fixture.ts";
import { ASAAS_FIXTURE_PREFIX, E2E_ASAAS_ENV, asaasFixture } from "./asaas.fixture.ts";
import { CNPJ_FIXTURE_PREFIX, cnpjFixture } from "./cnpj.fixture.ts";

/** The CNPJ query points to the local stand-in: tests never ask BrasilAPI. */
function useCnpjStandIn(): void {
  process.env.CNPJ_LOOKUP_URL = new URL(`${CNPJ_FIXTURE_PREFIX}/v1`, process.env.APP_URL).href;
}

/** Asaas points to the local stand-in: never the real service, never real money. */
function useAsaasStandIn(): void {
  Object.assign(process.env, E2E_ASAAS_ENV);
  process.env.ASAAS_API_URL = new URL(`${ASAAS_FIXTURE_PREFIX}/v3`, process.env.APP_URL).href;
}

/** Mercado Pago points to the local stand-in: never the real service, never real money. */
function useMercadoPagoStandIn(): void {
  Object.assign(process.env, E2E_MERCADO_PAGO_ENV);
  process.env.MERCADO_PAGO_API_URL = new URL(
    `${MERCADO_PAGO_FIXTURE_PREFIX}/api`,
    process.env.APP_URL,
  ).href;
  process.env.MERCADO_PAGO_AUTH_URL = new URL(
    `${MERCADO_PAGO_FIXTURE_PREFIX}/auth`,
    process.env.APP_URL,
  ).href;
}

const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

/** Consent belongs to the test harness, outside the application route tree. */
function consentFixture(): Plugin {
  const database = e2eDatabase();
  async function handle(
    request: IncomingMessage,
    response: ServerResponse,
    next: (error?: unknown) => void,
  ): Promise<void> {
    try {
      const url = new URL(request.url ?? "/", process.env.APP_URL);
      if (url.pathname !== "/__e2e/consent") {
        next();
        return;
      }
      const state = url.searchParams.get("state") ?? "";
      const redirectUri = url.searchParams.get("redirect_uri");
      const expected = new URL("/api/oauth/mercado_livre/callback", process.env.APP_URL).href;
      const record = await database.query.oauthStates.findFirst({
        where: eq(oauthStates.state, state),
      });
      if (redirectUri !== expected || record === undefined) {
        response.writeHead(400);
        response.end("Invalid test consent request");
        return;
      }
      const shopName = url.searchParams.get("shopName");
      let duplicate = false;
      if (shopName !== null) {
        duplicate = await isStoreNameTaken(database, { tenantId: record.tenantId, shopName });
        if (!duplicate) {
          const callback = new URL(redirectUri);
          callback.searchParams.set("state", state);
          callback.searchParams.set("code", encodeMockAuthorizationCode(shopName));
          response.writeHead(302, { location: callback.href });
          response.end();
          return;
        }
      }
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(
        `<!doctype html><html lang="pt-BR" data-hydrated><h1>Autorizar o SellBridge</h1><p>Test fixture</p><form method="get"><input type="hidden" name="state" value="${escape(state)}"><input type="hidden" name="redirect_uri" value="${escape(redirectUri)}"><label>Nome da loja<input name="shopName" required></label><button>Autorizar acesso</button></form>${duplicate ? `<p>O nome &quot;${escape(shopName ?? "")}&quot; não está disponível</p>` : ""}</html>`,
      );
    } catch (error) {
      next(error);
    }
  }
  return {
    name: "sellbridge-e2e-consent",
    configureServer(server) {
      server.httpServer?.once("close", () => void database.$client.end());
      server.middlewares.use((request, response, next) => {
        void handle(request, response, next);
      });
    },
  };
}

export default defineConfig(({ command }) => {
  if (command !== "serve" || process.env.NODE_ENV === "production") {
    throw new Error("The E2E Vite configuration cannot build or serve production.");
  }
  useMercadoPagoStandIn();
  useAsaasStandIn();
  useCnpjStandIn();
  return mergeConfig(base, {
    resolve: {
      alias: {
        "@/lib/server/marketplaces": fileURLToPath(
          new URL("./marketplaces.server.ts", import.meta.url),
        ),
        "@/features/supplier-panel/bling/bling-access.server": fileURLToPath(
          new URL("./bling-access.server.ts", import.meta.url),
        ),
        "./ibge-cities.server": fileURLToPath(new URL("./ibge-cities.fixture.ts", import.meta.url)),
      },
    },
    plugins: [consentFixture(), mercadoPagoFixture(), asaasFixture(), cnpjFixture()],
  });
});
