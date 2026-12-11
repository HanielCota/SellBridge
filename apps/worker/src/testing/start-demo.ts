import { randomBytes } from "node:crypto";
import { createConnectorRegistry } from "@sellbridge/marketplaces";
import {
  createDemoShopeeConnector,
  installDemoNetworkGuard,
} from "@sellbridge/marketplaces/testing";

if (process.env.NODE_ENV === "production") {
  throw new Error("The demo adapters cannot start in production.");
}
if (process.env.SELLBRIDGE_DEMO_MARKETPLACES !== "mock") {
  throw new Error("Set SELLBRIDGE_DEMO_MARKETPLACES=mock to start the demo worker.");
}
// Before anything else runs: nothing in the demo may leave this machine.
installDemoNetworkGuard();
const { environment } = await import("../environment.ts");
const { startWorker } = await import("../runtime.ts");

/** The demo never reaches a real marketplace or ERP: every direct call is refused here. */
async function refuseExternalCall(): Promise<Response> {
  return Response.json(
    { error: "demo", message: "External services are not reachable from the local demo" },
    { status: 503 },
  );
}

await startWorker(
  {
    ...createConnectorRegistry({}),
    shopee: createDemoShopeeConnector({
      appUrl: environment.APP_URL,
      webhookSecret: randomBytes(16).toString("hex"),
    }),
  },
  {
    accountAddressFetch: refuseExternalCall,
    erpStockFetch: refuseExternalCall,
    shopeeFetch: refuseExternalCall,
  },
);
