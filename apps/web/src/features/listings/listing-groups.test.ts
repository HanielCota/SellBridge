import type { ListingOverviewRow, ListingStoreStatus } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import { groupRunAction, listingCardEntries, storeNamesOf, variantName } from "./listing-groups";

const BAGS = { id: "family-bags", name: "Bolsa transversal" };

function store(storeName: string, status: ListingStoreStatus["status"]): ListingStoreStatus {
  return {
    id: `${storeName}-${status}`,
    storeConnectionId: `store-${storeName}`,
    status,
    errorReason: null,
    errorFixedBy: null,
    supplierNotifiedAt: null,
    pauseReason: null,
    descriptionError: null,
    syncError: null,
    attempts: 1,
    onMarketplace: true,
    creationInDoubt: false,
    removing: false,
    removalError: null,
    externalUrl: null,
    publishedAt: null,
    storeName,
    marketplace: "shopee",
    storeDisconnected: false,
    closed: false,
  };
}

function listing(
  listingId: string,
  overrides: Partial<ListingOverviewRow> = {},
): ListingOverviewRow {
  return {
    listingId,
    productId: `product-${listingId}`,
    title: "Bolsa",
    priceCents: 8990,
    costCents: 4000,
    weightGrams: null,
    sku: listingId,
    stock: 3,
    imageUrl: null,
    categorySlug: null,
    categoryName: null,
    supplierId: "supplier-1",
    supplierName: "Fornecedor",
    createdAt: new Date("2026-12-04T12:00:00Z"),
    updatedAt: new Date("2026-12-04T12:00:00Z"),
    unitsSold: 0,
    dailySales: [],
    stores: [store("Ana Shopee", "published")],
    unavailable: null,
    family: null,
    variantColor: null,
    variantSize: null,
    ...overrides,
  };
}

describe("listingCardEntries", () => {
  it("puts the colours of one grouped ad on a single card", () => {
    const rows = [
      listing("plain"),
      listing("black", { family: BAGS, variantColor: "Preta" }),
      listing("caramel", { family: BAGS, variantColor: "Caramelo" }),
      listing("wine", { family: BAGS, variantColor: "Vinho" }),
    ];

    const entries = listingCardEntries(rows);

    expect(entries.map((entry) => entry.kind)).toEqual(["single", "group"]);
    const group = entries[1];
    expect(group?.kind === "group" ? group.rows.map(variantName) : []).toEqual([
      "Preta",
      "Caramelo",
      "Vinho",
    ]);
  });

  it("keeps a group with one listing on the page as an ordinary card", () => {
    const entries = listingCardEntries([listing("black", { family: BAGS, variantColor: "Preta" })]);

    expect(entries).toEqual([
      { kind: "single", row: expect.objectContaining({ listingId: "black" }) },
    ]);
  });
});

describe("variantName", () => {
  it("names the colour and size, or falls back to the title", () => {
    expect(variantName(listing("a", { variantColor: "Preta", variantSize: "M" }))).toBe(
      "Preta · M",
    );
    expect(variantName(listing("b", { variantColor: "  " }))).toBe("Bolsa");
  });
});

describe("storeNamesOf", () => {
  it("names every store once", () => {
    const rows = [
      listing("a", { stores: [store("Ana Shopee", "published"), store("Ana ML", "published")] }),
      listing("b", { stores: [store("Ana Shopee", "published")] }),
    ];

    expect(storeNamesOf(rows)).toBe("Ana Shopee e Ana ML");
  });
});

describe("groupRunAction", () => {
  it("pauses while any colour still sells", () => {
    const rows = [
      listing("a", { stores: [store("Ana Shopee", "paused")] }),
      listing("b", { stores: [store("Ana Shopee", "published")] }),
    ];

    expect(groupRunAction(rows)).toBe("pause");
  });

  it("resumes once every colour is paused", () => {
    const rows = [listing("a", { stores: [store("Ana Shopee", "paused")] })];

    expect(groupRunAction(rows)).toBe("resume");
  });

  it("offers nothing while no colour is live nor paused", () => {
    const rows = [listing("a", { stores: [store("Ana Shopee", "error")] })];

    expect(groupRunAction(rows)).toBeNull();
  });
});
