import { remoteRemovalRefusal } from "@sellbridge/shared/listing-removal";
import type { ListingOverviewRow, ListingStoreStatus } from "@sellbridge/database/repositories";

type Marketplace = ListingStoreStatus["marketplace"];

/** "na Shopee", "no Mercado Livre": where the ad leaves, as the sentence reads it. */
const WHERE_IT_LEAVES: Readonly<Record<Marketplace, string>> = {
  shopee: "na Shopee",
  mercado_livre: "no Mercado Livre",
  tiktok_shop: "no TikTok Shop",
  mock: "na loja de teste",
};

function joinedWithAnd(parts: readonly string[]): string {
  if (parts.length <= 1) {
    return parts.join("");
  }
  return `${parts.slice(0, -1).join(", ")} e ${parts.at(-1) ?? ""}`;
}

export function deletionRefusal(listing: Pick<ListingOverviewRow, "stores">) {
  for (const store of listing.stores) {
    const reason = remoteRemovalRefusal(store.marketplace);
    if (store.onMarketplace && reason !== null) return reason;
  }
  return null;
}

/** "Sai do ar na Shopee (2) e no Mercado Livre (1) e não volta.", or null when none is live. */
export function leavingSentence(
  listings: readonly Pick<ListingOverviewRow, "stores">[],
): string | null {
  const onMarketplace = listings
    .filter((listing) => deletionRefusal(listing) === null)
    .flatMap((listing) => listing.stores.filter((store) => store.onMarketplace));
  if (onMarketplace.length === 0) {
    return null;
  }
  const counts = new Map<Marketplace, number>();
  for (const store of onMarketplace) {
    counts.set(store.marketplace, (counts.get(store.marketplace) ?? 0) + 1);
  }
  const places = [...counts].map(([marketplace, count]) =>
    counts.size === 1 && count === 1
      ? WHERE_IT_LEAVES[marketplace]
      : `${WHERE_IT_LEAVES[marketplace]} (${count})`,
  );
  const many = onMarketplace.length > 1;
  return `${many ? "Saem" : "Sai"} do ar ${joinedWithAnd(places)} e ${many ? "não voltam" : "não volta"}.`;
}
