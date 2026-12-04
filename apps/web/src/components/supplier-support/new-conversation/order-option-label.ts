import { BRAZIL_TIME_ZONE } from "@sellbridge/shared/brazil-time";
import type { ConversationOrder } from "@sellbridge/database/repositories";

// Order dates travel in UTC: show the day as the reseller lives it, not the browser's zone.
const dateFormatter = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  timeZone: BRAZIL_TIME_ZONE,
});

/** The order as the picker lists it: its marketplace number and the São Paulo day it was placed. */
export function orderOptionLabel(
  order: Pick<ConversationOrder, "externalOrderId" | "orderedAt">,
): string {
  return `Pedido #${order.externalOrderId} · ${dateFormatter.format(order.orderedAt)}`;
}
