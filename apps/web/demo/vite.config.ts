import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig, type Plugin } from "vite";
import {
  answerDemoShopeeConsent,
  DEMO_SHOPEE_AUTHORIZE_PATH,
  installDemoNetworkGuard,
} from "@sellbridge/marketplaces/testing";
import base from "../vite.config.ts";

function appUrl(): string {
  const value = process.env.APP_URL;
  if (value === undefined || value.trim() === "") {
    throw new Error("APP_URL is required for the demo server.");
  }
  return value;
}

function handleShopeeConsent(
  request: IncomingMessage,
  response: ServerResponse,
  next: (error?: unknown) => void,
): void {
  const url = new URL(request.url ?? "/", appUrl());
  if (url.pathname !== DEMO_SHOPEE_AUTHORIZE_PATH) {
    next();
    return;
  }
  const answer = answerDemoShopeeConsent(url, appUrl());
  if (answer.kind === "page") {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(answer.html);
    return;
  }
  if (answer.kind === "redirect") {
    response.writeHead(302, { location: answer.location });
    response.end();
    return;
  }
  response.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
  response.end("Pedido de autorização inválido.");
}

/** The Shopee consent stand-in belongs to the demo server, outside the application route tree. */
function shopeeConsent(): Plugin {
  return {
    name: "sellbridge-demo-shopee-consent",
    configureServer(server) {
      server.middlewares.use(handleShopeeConsent);
    },
  };
}

export default defineConfig(({ command }) => {
  if (command !== "serve" || process.env.NODE_ENV === "production") {
    throw new Error("The demo Vite configuration cannot build or serve production.");
  }
  if (process.env.SELLBRIDGE_DEMO_MARKETPLACES !== "mock") {
    throw new Error("Set SELLBRIDGE_DEMO_MARKETPLACES=mock to start the demo server.");
  }
  // The app runs in this process: nothing in the demo may leave this machine.
  installDemoNetworkGuard();
  return mergeConfig(base, {
    resolve: {
      alias: {
        "@/lib/server/marketplaces": fileURLToPath(
          new URL("./marketplaces.server.ts", import.meta.url),
        ),
      },
    },
    plugins: [shopeeConsent()],
  });
});
