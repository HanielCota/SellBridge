import type { RateLimitStore } from "@sellbridge/shared/redis-rate-limit-store";
import {
  createAuthRateLimitStorage,
  createMemoryRateLimitStore,
} from "@/lib/server/auth-rate-limit";
import { clientAddress } from "@/lib/server/client-address";
import { environment } from "@/lib/server/environment";
import { sharedRateLimitStore } from "@/lib/server/queues";

/** Immediate enqueues per source address and shop per minute. */
export const MERCADO_LIVRE_ENQUEUE_LIMIT_PER_MINUTE = 600;
const ONE_MINUTE_IN_SECONDS = 60;

let shopStore: Pick<RateLimitStore, "consume"> | null = null;

function store(): Pick<RateLimitStore, "consume"> {
  if (shopStore !== null) {
    return shopStore;
  }
  shopStore = createAuthRateLimitStorage({
    shared: sharedRateLimitStore("mercado-livre-notice-enqueues"),
    fallback: createMemoryRateLimitStore(),
    keySecret: environment.BETTER_AUTH_SECRET,
  });
  return shopStore;
}

/**
 * The payload's shop ID is unsigned. Scope the counter to the address supplied by the
 * trusted proxy as well, so different sources do not spend each other's allowance.
 * The event must already be stored: the worker sweeps pending events over the limit.
 */
export async function canEnqueueMercadoLivreNotice(
  request: Request,
  externalShopId: string,
): Promise<boolean> {
  const source = clientAddress(request, environment.CLIENT_IP_HEADER);
  const decision = await store().consume(JSON.stringify([source, externalShopId]), {
    window: ONE_MINUTE_IN_SECONDS,
    max: MERCADO_LIVRE_ENQUEUE_LIMIT_PER_MINUTE,
  });
  return decision.allowed;
}
