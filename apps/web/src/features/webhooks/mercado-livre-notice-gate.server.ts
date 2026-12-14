import { isKnownMarketplaceShop } from "@sellbridge/database/repositories";
import type { RateLimitStore } from "@sellbridge/shared/redis-rate-limit-store";
import {
  createAuthRateLimitStorage,
  createMemoryRateLimitStore,
} from "@/lib/server/auth-rate-limit";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { sharedRateLimitStore } from "@/lib/server/queues";

/**
 * Notices per shop per minute, far above what a busy seller receives. One above it is answered
 * with a 200 and dropped; the periodic order, question and shipment checks still read the shop.
 */
export const MERCADO_LIVRE_NOTICES_PER_SHOP_PER_MINUTE = 600;
const ONE_MINUTE_IN_SECONDS = 60;

export type NoticeGateDecision =
  | { readonly kind: "accept" }
  | { readonly kind: "unknown_shop" }
  | { readonly kind: "rate_limited" };

let shopStore: Pick<RateLimitStore, "consume"> | null = null;

function store(): Pick<RateLimitStore, "consume"> {
  if (shopStore !== null) {
    return shopStore;
  }
  shopStore = createAuthRateLimitStorage({
    shared: sharedRateLimitStore("mercado-livre-notices"),
    fallback: createMemoryRateLimitStore(),
    keySecret: environment.BETTER_AUTH_SECRET,
  });
  return shopStore;
}

/**
 * Lets a Mercado Livre notice through only for a shop we know, within the per-shop limit. The
 * notice is still only a prompt: the worker reads the resource again with the store's token.
 */
export async function admitMercadoLivreNotice(
  externalShopId: string | null,
): Promise<NoticeGateDecision> {
  if (externalShopId === null || externalShopId.trim() === "") {
    return { kind: "unknown_shop" };
  }
  const decision = await store().consume(externalShopId, {
    window: ONE_MINUTE_IN_SECONDS,
    max: MERCADO_LIVRE_NOTICES_PER_SHOP_PER_MINUTE,
  });
  if (decision.allowed) {
    const known = await isKnownMarketplaceShop(database, "mercado_livre", externalShopId);
    return known ? { kind: "accept" } : { kind: "unknown_shop" };
  }
  return { kind: "rate_limited" };
}
