import type { ListingOverviewRow, ListingStoreStatus } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import { COVER_CHOICE_NEEDED_REASON } from "@sellbridge/shared/listing-ai";
import { CLOSED_LISTING_REASON } from "@sellbridge/shared/listing-rules";
import { SHOPEE_BANNED_NOTICE } from "@sellbridge/shared/shopee-attributes";
import { failedListingFix, hasSecondaryRetry, stoppedReasonText } from "./failed-listing-fix";

function store(
  storeName: string,
  status: ListingStoreStatus["status"],
  errorReason: string | null = null,
): ListingStoreStatus {
  return {
    id: storeName,
    storeConnectionId: `store-${storeName}`,
    status,
    errorReason,
    pauseReason: null,
    descriptionError: null,
    syncError: null,
    errorFixedBy: null,
    supplierNotifiedAt: null,
    attempts: 1,
    onMarketplace: false,
    creationInDoubt: false,
    removing: false,
    removalError: null,
    externalUrl: null,
    publishedAt: null,
    storeName,
    marketplace: "mock",
    storeDisconnected: false,
    closed: false,
  };
}

function listing(
  stores: ListingStoreStatus[],
  stock = 10,
  unavailable: ListingOverviewRow["unavailable"] = null,
): ListingOverviewRow {
  return {
    listingId: "listing-1",
    productId: "product-1",
    title: "Bermuda - Azul",
    priceCents: 9290,
    costCents: 5000,
    weightGrams: null,
    sku: "S-1",
    stock,
    imageUrl: null,
    categorySlug: null,
    categoryName: null,
    supplierId: "supplier-1",
    supplierName: "Fornecedor",
    createdAt: new Date(),
    updatedAt: new Date(),
    unitsSold: 0,
    dailySales: [],
    stores,
    unavailable,
    family: null,
    variantColor: null,
    variantSize: null,
  };
}

function refused(fixer: ListingStoreStatus["errorFixedBy"], notifiedAt: Date | null = null) {
  return {
    ...store("Shopee", "error", "Falta a marca."),
    errorFixedBy: fixer,
    supplierNotifiedAt: notifiedAt,
  };
}

describe("failedListingFix", () => {
  it("offers nothing for a closed listing, which only a new publication replaces", () => {
    const closed = { ...store("Loja A", "error", CLOSED_LISTING_REASON), closed: true };

    expect(failedListingFix(listing([closed]))).toEqual({ kind: "closed" });
  });

  it("offers to make the AI cover again when the automatic cover stopped", () => {
    const stopped = store("Shopee", "error", COVER_CHOICE_NEEDED_REASON);

    expect(failedListingFix(listing([stopped]))).toEqual({ kind: "cover" });
  });

  it("offers to tell the supplier when its data is missing", () => {
    expect(failedListingFix(listing([refused("supplier")]))).toEqual({ kind: "supplier" });
  });

  it("says when the supplier was told, instead of offering to tell again", () => {
    const notifiedAt = new Date("2026-12-05T13:00:00Z");

    expect(failedListingFix(listing([refused("supplier", notifiedAt)]))).toEqual({
      kind: "supplier_notified",
      notifiedAt,
    });
  });

  it("offers to tell the supplier while one refused store was not told yet", () => {
    const told = refused("supplier", new Date("2026-12-05T13:00:00Z"));
    const notTold = { ...refused("supplier"), id: "other", storeName: "Loja B" };

    expect(failedListingFix(listing([told, notTold]))).toEqual({ kind: "supplier" });
  });

  it("offers to correct the title only when the title was refused", () => {
    expect(failedListingFix(listing([refused("title")]))).toEqual({ kind: "title" });
  });

  it("offers only the retry for a refusal no one named, even with an editable title", () => {
    expect(failedListingFix(listing([refused(null)]))).toEqual({ kind: "retry" });
  });

  it("offers only the retry for a refused title the marketplace already holds", () => {
    const live = { ...refused("title"), onMarketplace: true };

    expect(failedListingFix(listing([live]))).toEqual({ kind: "retry" });
  });

  it("offers to delete the publication, not to retry, when Shopee banned the item", () => {
    const banned = store("Vitrine Shopee", "error", SHOPEE_BANNED_NOTICE);

    expect(failedListingFix(listing([banned]))).toEqual({ kind: "delete" });
  });

  it("offers to delete when the banned notice carries Shopee's reason", () => {
    const reason =
      "A Shopee bloqueou este anúncio: foto não permitida pela Shopee.\nMotivo da Shopee: “Watermark”";

    expect(failedListingFix(listing([store("Vitrine Shopee", "error", reason)]))).toEqual({
      kind: "delete",
    });
  });
});

describe("hasSecondaryRetry", () => {
  it("keeps the retry beside the fix when the supplier or the title has to act", () => {
    expect(hasSecondaryRetry({ kind: "supplier" })).toBe(true);
    expect(hasSecondaryRetry({ kind: "title" })).toBe(true);
  });

  it("offers no retry for a closed listing, which nothing brings back", () => {
    expect(hasSecondaryRetry({ kind: "closed" })).toBe(false);
  });

  it("has no second retry when the card's one button already retries or deletes", () => {
    expect(hasSecondaryRetry({ kind: "retry" })).toBe(false);
    expect(hasSecondaryRetry({ kind: "cover" })).toBe(false);
    expect(hasSecondaryRetry({ kind: "delete" })).toBe(false);
    expect(hasSecondaryRetry({ kind: "supplier_notified", notifiedAt: new Date() })).toBe(false);
  });
});

describe("stoppedReasonText", () => {
  it("adds when the supplier was told, in Brazil's date", () => {
    const notifiedAt = new Date("2026-12-21T02:00:00Z");

    const text = stoppedReasonText("Falta o peso.", { kind: "supplier_notified", notifiedAt });

    expect(text).toBe("Falta o peso.\nFornecedor avisado em 20/12/2026.");
  });

  it("keeps the reason as it is for any other refusal", () => {
    expect(stoppedReasonText("Falta o peso.", { kind: "supplier" })).toBe("Falta o peso.");
  });
});
