import type { ListingOverviewRow, ListingStoreStatus } from "@sellbridge/database/repositories";
import { unavailableListingMessage } from "@sellbridge/shared/catalog-availability";
import { AI_COVER_WAITING_REASON, COVER_CHOICE_NEEDED_REASON } from "@sellbridge/shared/listing-ai";
import { CLOSED_LISTING_REASON } from "@sellbridge/shared/listing-rules";
import { SHOPEE_NO_CATEGORY_REFUSAL } from "@sellbridge/shared/shopee-attributes";
import { describe, expect, it } from "vitest";
import {
  COVER_WAITING_REASON,
  isBeingDeleted,
  listingHealth,
  listingNamedState,
  listingRunState,
} from "./listing-health";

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

describe("listingHealth", () => {
  it("puts an unavailable product first, with the cause and who brings it back", () => {
    const row = listing([store("Loja A", "paused")], 0, "supplier_inactive");
    expect(listingHealth(row)).toEqual({
      tone: "attention",
      label: "Fornecedor inativo",
      reason: unavailableListingMessage("supplier_inactive"),
    });
  });

  it("names the store where the listing is live when there is only one", () => {
    expect(listingHealth(listing([store("Loja A", "published")]))).toEqual({
      tone: "live",
      label: "No ar na Loja A",
      reason: null,
    });
  });

  it("says a disconnected store's listing is off, with the way back, instead of live", () => {
    const row = listing([{ ...store("Loja A", "published"), storeDisconnected: true }]);

    expect(listingHealth(row)).toEqual({
      tone: "attention",
      label: "Loja A desconectada",
      reason: "Reconecte a loja para voltar a vender este produto.",
    });
  });

  it("says a closed listing ended, even on a disconnected store or out of the catalog", () => {
    const closed = {
      ...store("Loja A", "error", CLOSED_LISTING_REASON),
      closed: true,
      storeDisconnected: true,
    };
    const ended = { tone: "error", label: "Encerrado", reason: CLOSED_LISTING_REASON };

    expect(listingHealth(listing([closed]))).toEqual(ended);
    expect(listingHealth(listing([closed], 0, "supplier_inactive"))).toEqual(ended);
    expect(listingNamedState(listing([closed]))).toBe("closed");
  });

  it("keeps a listing live elsewhere as live, with the store where it was closed", () => {
    const row = listing([
      store("Loja A", "published"),
      { ...store("Loja B", "error", CLOSED_LISTING_REASON), closed: true },
    ]);

    expect(listingHealth(row)).toEqual({
      tone: "live",
      label: "No ar na Loja A",
      reason: "Encerrado na Loja B. Para vender lá, publique de novo pelo Catálogo.",
    });
  });

  it("counts the disconnected stores when there are several", () => {
    const row = listing([
      { ...store("A", "published"), storeDisconnected: true },
      { ...store("B", "paused"), storeDisconnected: true },
      store("C", "published"),
    ]);

    expect(listingHealth(row).label).toBe("2 lojas desconectadas");
  });

  it("counts the stores when there are several", () => {
    const row = listing([store("A", "published"), store("B", "published")]);
    expect(listingHealth(row).label).toBe("No ar em 2 lojas");
  });

  it("puts a failed store first, with the marketplace's reason", () => {
    const row = listing([store("A", "paused"), store("Shopee", "error", "Falta a marca")], 0);
    expect(listingHealth(row)).toEqual({
      tone: "error",
      label: "Não publicado na Shopee",
      reason: "Falta a marca",
    });
  });

  it("shows an older Shopee no-category refusal with the text that names its button", () => {
    const olderText =
      "A Shopee não encontrou uma categoria. Use um título que identifique o produto.";
    const row = listing([store("Shopee", "error", olderText)], 0);

    const health = listingHealth(row);

    expect(health.reason).toBe(SHOPEE_NO_CATEGORY_REFUSAL);
  });

  it("shows a stopped AI cover as waiting for the cover, with what to tap", () => {
    const row = listing([store("Shopee", "error", COVER_CHOICE_NEEDED_REASON)]);

    expect(listingHealth(row)).toEqual({
      tone: "error",
      label: "Esperando a capa",
      reason: COVER_WAITING_REASON,
    });
  });

  it("says the cover is being made while the AI retries it by itself", () => {
    const row = listing([store("Shopee", "pending", AI_COVER_WAITING_REASON)]);

    expect(listingHealth(row)).toEqual({
      tone: "busy",
      label: "Fazendo a capa",
      reason: AI_COVER_WAITING_REASON,
    });
  });

  it("warns about missing stock before work in progress or pauses", () => {
    const row = listing([store("A", "publishing"), store("B", "paused")], 0);
    expect(listingHealth(row)).toMatchObject({ tone: "attention" });
  });

  it("shows publishing before pauses", () => {
    const row = listing([store("A", "pending"), store("B", "paused")]);
    expect(listingHealth(row).label).toBe("Publicando na A");
  });

  it("stops a listing whose price no longer pays, ahead of any other pause", () => {
    const disconnected = { ...store("A", "paused"), pauseReason: "store_disconnected" as const };
    const belowFloor = { ...store("B", "paused"), pauseReason: "price_below_floor" as const };

    const health = listingHealth(listing([disconnected, belowFloor]));

    expect(health).toMatchObject({
      tone: "attention",
      label: "Dando prejuízo",
      reason:
        "Pausado porque o preço não cobre o custo e as taxas. Ajuste o preço e ele volta a vender sozinho.",
    });
  });

  it("shows where it is paused", () => {
    const row = listing([store("A", "published"), store("B", "paused"), store("C", "paused")]);
    expect(listingHealth(row)).toMatchObject({ tone: "paused", label: "Pausado em 2 lojas" });
  });
});

describe("refused stock or price updates", () => {
  it("tells a live listing the marketplace refused its new stock or price, naming the store", () => {
    const refused = { ...store("Shopee", "published"), syncError: "A Shopee recusou o preço." };
    const row = listing([store("Loja A", "published"), refused]);

    expect(listingHealth(row)).toEqual({
      tone: "live",
      label: "No ar em 2 lojas",
      reason: "Shopee: A Shopee recusou o preço.",
    });
  });

  it("puts a refused update before the pause reason, since the marketplace may still sell it", () => {
    const refused = {
      ...store("Shopee", "paused"),
      pauseReason: "seller" as const,
      syncError: "Não deu para atualizar o estoque.",
    };

    expect(listingHealth(listing([refused])).reason).toBe("Não deu para atualizar o estoque.");
  });

  it("tells a refused update of a live store while another store is paused", () => {
    const refused = { ...store("Shopee", "published"), syncError: "A Shopee recusou o preço." };
    const row = listing([store("Loja A", "paused"), refused]);

    expect(listingHealth(row).reason).toBe("Shopee: A Shopee recusou o preço.");
  });
});

describe("listingRunState", () => {
  it("is live, paused or busy by what the stores are doing", () => {
    expect(listingRunState(listing([store("A", "published")]))).toBe("live");
    expect(listingRunState(listing([store("A", "published"), store("B", "paused")]))).toBe(
      "paused",
    );
    expect(listingRunState(listing([store("A", "publishing")]))).toBe("busy");
  });

  it("is off when a store failed or the supplier ran out", () => {
    expect(listingRunState(listing([store("A", "error")]))).toBe("off");
    expect(listingRunState(listing([store("A", "published")], 0))).toBe("off");
  });
});

describe("listingNamedState", () => {
  it("names a listing the catalog stops as paused, the tab that counts it", () => {
    const stopped = listing([store("A", "published")], 10, "cost_above_price");
    expect(listingRunState(stopped)).toBe("off");
    expect(listingNamedState(stopped)).toBe("paused");
  });

  it("keeps the run state of a stopped listing that never went live, as its tab does", () => {
    const failed = listing([store("A", "error")], 10, "cost_above_price");
    expect(listingNamedState(failed)).toBe("off");
  });

  it("names a refused listing as not published, never as turned off", () => {
    expect(listingNamedState(listing([store("A", "error")]))).toBe("failed");
  });

  it("keeps the run state for every other listing", () => {
    expect(listingNamedState(listing([store("A", "published")]))).toBe("live");
    expect(listingNamedState(listing([store("A", "published")], 0))).toBe("off");
  });
});

function deleting(status: ListingStoreStatus["status"]): ListingOverviewRow {
  return listing([{ ...store("A", status), removing: true }]);
}

describe("a listing being deleted", () => {
  it("shows it is leaving the store, whatever its state was", () => {
    expect(listingHealth(deleting("published")).label).toBe("Excluindo da loja");
    expect(listingHealth(deleting("error")).label).toBe("Excluindo da loja");
    expect(listingNamedState(deleting("paused"))).toBe("removing");
  });

  it("tells why the store refused to delete a listing it kept paused", () => {
    const refused = listing([
      {
        ...store("A", "paused"),
        pauseReason: "removal_refused",
        removalError: "A Shopee não deixa apagar um anúncio em promoção.",
      },
    ]);

    const health = listingHealth(refused);

    expect(health.reason).toBe(
      "Não foi excluída: A Shopee não deixa apagar um anúncio em promoção.",
    );
    expect(isBeingDeleted(refused)).toBe(false);
  });

  it("shows a refused deletion while the listing remains live", () => {
    const refused = listing([
      {
        ...store("A", "published"),
        removalError: "Esta publicação tem venda que o comprador ainda não recebeu.",
      },
    ]);

    expect(listingHealth(refused)).toMatchObject({
      tone: "live",
      reason: "Não foi excluída: Esta publicação tem venda que o comprador ainda não recebeu.",
    });
  });
});
