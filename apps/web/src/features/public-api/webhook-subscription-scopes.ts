import { forbiddenError } from "@sellbridge/shared/errors";
import { API_EVENT_TYPES, type ApiEventType, type ApiScope } from "@sellbridge/shared/public-api";

const EVENT_SCOPES: Record<ApiEventType, ApiScope> = {
  "order.created": "orders:read",
  "order.status_changed": "orders:read",
  "listing.published": "listings:read",
  "listing.failed": "listings:read",
};

/** Resolve the wildcard to the event types authorized at creation time. */
export function authorizedWebhookEvents(
  requested: readonly ApiEventType[],
  scopes: readonly ApiScope[],
): ApiEventType[] {
  const types = requested.length > 0 ? requested : API_EVENT_TYPES;
  const missing = ["events:read" as const, ...types.map((type) => EVENT_SCOPES[type])].find(
    (scope) => !scopes.includes(scope),
  );
  if (missing !== undefined) {
    throw forbiddenError(`Esta chave precisa do escopo "${missing}" para assinar esses eventos.`);
  }
  return [...types];
}
