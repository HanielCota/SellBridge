import type { ListingStoreStatus } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import { deletionRefusal, leavingSentence } from "./listing-deletion";

function store(
  marketplace: ListingStoreStatus["marketplace"],
  onMarketplace: boolean,
): ListingStoreStatus {
  return {
    id: crypto.randomUUID(),
    storeConnectionId: "store-1",
    status: onMarketplace ? "published" : "error",
    errorReason: null,
    pauseReason: null,
    descriptionError: null,
    syncError: null,
    errorFixedBy: null,
    supplierNotifiedAt: null,
    attempts: 1,
    onMarketplace,
    creationInDoubt: false,
    removing: false,
    removalError: null,
    externalUrl: null,
    publishedAt: null,
    storeName: "Loja",
    marketplace,
    storeDisconnected: false,
    closed: false,
  };
}

function deleted(...stores: ListingStoreStatus[]) {
  return { listingId: crypto.randomUUID(), title: "Bermuda - Azul", stores };
}

describe("leavingSentence", () => {
  it("keeps TikTok local drafts removable without promising remote deletion", () => {
    const live = deleted(store("tiktok_shop", true), store("shopee", true));
    expect(deletionRefusal(live)).toContain("TikTok Shop");
    expect(leavingSentence([live])).toBeNull();
    expect(deletionRefusal(deleted(store("tiktok_shop", false)))).toBeNull();
  });
  it("names the one store a single live ad leaves", () => {
    expect(leavingSentence([deleted(store("shopee", true))])).toBe(
      "Sai do ar na Shopee e não volta.",
    );
  });

  it("counts the ads that leave each marketplace", () => {
    const listings = [
      deleted(store("shopee", true)),
      deleted(store("shopee", true)),
      deleted(store("mercado_livre", true)),
    ];

    expect(leavingSentence(listings)).toBe(
      "Saem do ar na Shopee (2) e no Mercado Livre (1) e não voltam.",
    );
  });

  it("says nothing leaves a store when none was live there", () => {
    expect(leavingSentence([deleted(store("shopee", false))])).toBeNull();
  });
});
