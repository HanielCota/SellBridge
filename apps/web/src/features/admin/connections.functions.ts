import {
  countStoreConnectionProblems,
  getMarketplaceHealthFacts,
  listStoreConnectionsOverview,
} from "@sellbridge/database/repositories";
import { MARKETPLACE_LABELS } from "@sellbridge/marketplaces";
import { createServerFn } from "@tanstack/react-start";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { staffMiddleware } from "@/lib/server/middleware";
import { failureText } from "./connection-failures";
import {
  assessPlatformHealth,
  connectionsPageRequestSchema,
  connectionsSearchSchema,
  ordersWindowStart,
  PLATFORM_MARKETPLACES,
  platformHealthReason,
  platformWindowStart,
  type PlatformMarketplace,
} from "./connections";

const PAGE_SIZE = 25;

function isSet(value: string | undefined): boolean {
  return value !== undefined && value.trim() !== "";
}

/** Only words leave the server: whether the app is set up and which hosts it talks to. */
function platformSetup(marketplace: PlatformMarketplace) {
  if (marketplace === "shopee") {
    return {
      configured: isSet(environment.SHOPEE_PARTNER_ID) && isSet(environment.SHOPEE_PARTNER_KEY),
      sandbox: environment.SHOPEE_SANDBOX,
    };
  }
  return {
    configured:
      isSet(environment.MERCADO_LIVRE_CLIENT_ID) && isSet(environment.MERCADO_LIVRE_CLIENT_SECRET),
    sandbox: false,
  };
}

/** One marketplace's card on `/admin/conexoes`; the Claude connector reads the same facts. */
export async function platformCard(marketplace: PlatformMarketplace, now: Date) {
  const setup = platformSetup(marketplace);
  const facts = await getMarketplaceHealthFacts(
    database,
    marketplace,
    platformWindowStart(now),
    ordersWindowStart(now),
  );
  const health = assessPlatformHealth({ configured: setup.configured, ...facts }, now);
  return {
    marketplace,
    label: MARKETPLACE_LABELS[marketplace],
    ...setup,
    health,
    healthReason: platformHealthReason(health, { configured: setup.configured, ...facts }),
    lastSuccessfulSyncAt: facts.lastSuccessfulSyncAt,
    lastNoticeAt: facts.lastNoticeAt,
    activeStores: facts.activeStores,
    storesNeedingReconnect: facts.storesNeedingReconnect,
    recentOrders: facts.recentOrders,
    failureCount: facts.failureCount,
    topFailures: facts.topFailures.map((group) => ({
      text: failureText(marketplace, group),
      count: group.count,
      lastSeenAt: group.lastSeenAt,
    })),
  };
}

/**
 * `/admin/conexoes`: SellBridge's link with each marketplace, read from what is already stored
 * (no call to the marketplace). Error texts are for the people who fix them, so only roles with
 * `audit.view` (admins) read it, checked on every call.
 */
export const adminGetPlatformConnections = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("audit.view")])
  .handler(async () => {
    const now = new Date();
    return Promise.all(PLATFORM_MARKETPLACES.map((marketplace) => platformCard(marketplace, now)));
  });

/** Every customer's stores, problems first, with the count of problems for the chosen channel. */
export const adminListStoreConnections = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("audit.view")])
  .validator(connectionsPageRequestSchema)
  .handler(async ({ data }) => {
    const page = await listStoreConnectionsOverview(database, {
      marketplace: data.marketplace,
      onlyProblems: data.problems,
      cursor: data.cursor,
      limit: PAGE_SIZE,
      ordersSince: ordersWindowStart(new Date()),
    });
    return {
      items: page.items.map((store) => ({
        ...store,
        marketplaceLabel: MARKETPLACE_LABELS[store.marketplace],
      })),
      nextCursor: page.nextCursor,
    };
  });

export const adminCountStoreConnectionProblems = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("audit.view")])
  .validator(connectionsSearchSchema.pick({ marketplace: true }))
  .handler(async ({ data }) => await countStoreConnectionProblems(database, data.marketplace));
