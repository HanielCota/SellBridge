import { hasMarketplaceCause } from "@sellbridge/marketplaces";

/** Shopee refuses shops that have not finished Seller Registration in its Seller Center. */
const SELLER_REGISTRATION_REFUSALS = ["error_kyc_auth", "common.error_kyc_auth"] as const;

/** Whether Shopee refused the connection because the seller registration is unfinished. */
export function isSellerRegistrationRefusal(error: unknown): boolean {
  return SELLER_REGISTRATION_REFUSALS.some((cause) => hasMarketplaceCause(error, cause));
}

/** Whether Shopee refused the connection because the shop is banned there. */
export function isBannedShopRefusal(error: unknown): boolean {
  return hasMarketplaceCause(error, "shop_banned");
}
