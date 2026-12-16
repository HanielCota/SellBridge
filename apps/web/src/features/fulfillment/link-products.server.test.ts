import { describe, expect, it, vi } from "vitest";

const listSellableCatalog = vi.hoisted(() =>
  vi.fn<
    (
      database: unknown,
      tenantId: string,
      filters: { search?: string },
      pagination: { page: number; pageSize: number },
    ) => Promise<{ items: never[]; total: number; page: number; totalPages: number }>
  >(),
);

vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@sellbridge/database/repositories", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/database/repositories")>()),
  listSellableCatalog,
}));

const { searchLinkProducts } = await import("./link-products.server");

describe("searchLinkProducts", () => {
  it("brings far more than six products per page and tells how many pages there are", async () => {
    listSellableCatalog.mockResolvedValue({ items: [], total: 164, page: 1, totalPages: 5 });

    const page = await searchLinkProducts("tenant-1", "camiseta", 1);

    expect(listSellableCatalog.mock.calls[0]?.[3]).toEqual({ page: 1, pageSize: 40 });
    expect(page).toMatchObject({ total: 164, totalPages: 5 });
  });
});
