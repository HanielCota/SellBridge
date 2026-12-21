import { getMarketplaceHealthFacts } from "@sellbridge/database/repositories";
import { MARKETPLACE_LABELS } from "@sellbridge/marketplaces";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { failureText } from "./connection-failures";
import {
  assessPlatformHealth,
  ordersWindowStart,
  platformHealthReason,
  platformWindowStart,
  type PlatformMarketplace,
} from "./connections";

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

/**
 * One marketplace's card on `/admin/conexoes`; the Claude connector reads the same facts. Kept out
 * of `connections.functions.ts`, where a plain export keeps the database in the browser bundle.
 */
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
