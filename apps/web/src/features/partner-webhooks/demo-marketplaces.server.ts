import { logger } from "@sellbridge/shared/logger";

/**
 * The local demo switch (`SELLBRIDGE_DEMO_MARKETPLACES=mock`): Shopee is simulated and no AI is
 * asked. Refused in production, whatever the variable says.
 */
export function isDemoMarketplaces(): boolean {
  if (process.env.SELLBRIDGE_DEMO_MARKETPLACES !== "mock") {
    return false;
  }
  if (process.env.NODE_ENV === "production") {
    logger.error("partner_demo.refused_in_production", {});
    return false;
  }
  return true;
}
