import { describe, expect, it, vi } from "vitest";

interface CatalogRow {
  id: string;
  supplierId: string;
  sku: string;
  title: string;
  supplierName: string;
  imageUrl: string | null;
  stock: number;
  costCents: number;
  model: null;
  color: null;
  size: null;
}

const product: CatalogRow = {
  id: "product-1",
  supplierId: "supplier-1",
  sku: "SKU-1",
  title: "Camiseta",
  supplierName: "Fornecedor",
  imageUrl: null,
  stock: 10,
  costCents: 2_000,
  model: null,
  color: null,
  size: null,
};

vi.mock("@/features/supplier-payments/reseller-price.server", () => ({
  withResellerPrices: async (items: readonly CatalogRow[]) =>
    items.map((item) => ({ ...item, costCents: item.costCents + 199 })),
}));

const listSellableCatalog = vi.hoisted(() =>
  vi.fn<
    (
      database: unknown,
      tenantId: string,
      filters: { search?: string },
      pagination: { page: number; pageSize: number },
    ) => Promise<{ items: CatalogRow[]; total: number; page: number; totalPages: number }>
  >(),
);

vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@sellbridge/database/repositories", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/database/repositories")>()),
  listSellableCatalog,
}));

const { searchLinkProducts, suggestLinkProducts } = await import("./link-products.server");

describe("searchLinkProducts", () => {
  it("uses reseller catalog prices for both the search result and the suggestion", async () => {
    listSellableCatalog.mockResolvedValue({ items: [product], total: 1, page: 1, totalPages: 1 });

    const page = await searchLinkProducts("tenant-1", "camiseta", 1);
    const suggestions = await suggestLinkProducts("tenant-1", ["Camiseta"]);

    expect(page.items).toMatchObject([{ id: product.id, costCents: 2_199 }]);
    expect(suggestions).toMatchObject([{ id: product.id, costCents: 2_199 }]);
  });

  it("brings far more than six products per page and tells how many pages there are", async () => {
    listSellableCatalog.mockResolvedValue({ items: [], total: 164, page: 1, totalPages: 5 });

    const page = await searchLinkProducts("tenant-1", "camiseta", 1);

    expect(listSellableCatalog.mock.calls[0]?.[3]).toEqual({ page: 1, pageSize: 40 });
    expect(page).toMatchObject({ total: 164, totalPages: 5 });
  });
});
