import { listSellableCatalog } from "@sellbridge/database/repositories";
import { database } from "@/lib/server/database";
import { withResellerPrices } from "@/features/supplier-payments/reseller-price.server";
import { adProductSearch } from "./ad-product-search";
import type { LinkProduct } from "./link-products";
import { adNameOf, suggestedProduct } from "./link-suggestion";

const RESULTS_PER_PAGE = 40;
// Enough to hold every colour and size of the few grids an ad name finds.
const SUGGESTION_CANDIDATES = 100;

type CatalogPage = Awaited<ReturnType<typeof listSellableCatalog>>;

function linkProduct(product: CatalogPage["items"][number]): LinkProduct {
  return {
    id: product.id,
    sku: product.sku,
    title: product.title,
    supplierName: product.supplierName,
    imageUrl: product.imageUrl,
    stock: product.stock,
    costCents: product.costCents,
    modelId: product.model?.id ?? null,
    modelTitle: product.model?.title ?? null,
    color: product.color,
    size: product.size,
  };
}

function searchCatalog(tenantId: string, query: string, page: number, pageSize: number) {
  return listSellableCatalog(
    database,
    tenantId,
    {
      search: query.trim() === "" ? undefined : query,
      sort: "title",
      includeGridCombinations: true,
    },
    { page, pageSize },
  );
}

/** One page of the products a sold item may be tied to, with the grid each belongs to. */
export async function searchLinkProducts(tenantId: string, query: string, page: number) {
  const result = await searchCatalog(tenantId, query, page, RESULTS_PER_PAGE);
  return {
    items: (await withResellerPrices(result.items)).map(linkProduct),
    total: result.total,
    page: result.page,
    totalPages: result.totalPages,
  };
}

/** For each sold item title, the product the picker proposes, or null when it is not sure. */
export async function suggestLinkProducts(
  tenantId: string,
  titles: readonly string[],
): Promise<(LinkProduct | null)[]> {
  const suggestions = await Promise.all(
    titles.map(async (title) => {
      const query = adProductSearch(adNameOf(title));
      if (query === "") {
        return null;
      }
      const candidates = await searchCatalog(tenantId, query, 1, SUGGESTION_CANDIDATES);
      const suggestion = suggestedProduct(title, candidates.items.map(linkProduct));
      return candidates.items.find((product) => product.id === suggestion?.id) ?? null;
    }),
  );
  const priced = await withResellerPrices(suggestions.filter((candidate) => candidate !== null));
  const productsById = new Map(priced.map((product) => [product.id, linkProduct(product)]));
  return suggestions.map((product) =>
    product === null ? null : (productsById.get(product.id) ?? null),
  );
}
