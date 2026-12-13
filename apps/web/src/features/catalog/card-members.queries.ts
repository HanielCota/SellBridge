import type {
  SellableCatalogProduct,
  StoreCatalogProduct,
} from "@sellbridge/database/repositories";
import { queryOptions } from "@tanstack/react-query";
import { getCatalogLooseGroupMembers, getCatalogModelMembers } from "./catalog.functions";
import { looseMembersAsModel } from "./loose-group-card";

const MEMBERS_STALE_MILLISECONDS = 60_000;

/**
 * The colours and sizes behind a card that joins them: a model's combinations, or loose products
 * dressed as one model. A plain product is its own one option.
 */
async function cardMembers(product: StoreCatalogProduct): Promise<SellableCatalogProduct[]> {
  if (product.model !== null) {
    return await getCatalogModelMembers({ data: { modelIds: [product.model.id] } });
  }
  const productIds = product.looseGroup?.productIds ?? [];
  if (productIds.length === 0) {
    return [product];
  }
  const members = await getCatalogLooseGroupMembers({ data: { productIds } });
  return looseMembersAsModel(product, members);
}

/** Shared by the product sheet and the publish window, so opening one after the other loads once. */
export const cardMembersQueryOptions = (product: StoreCatalogProduct) =>
  queryOptions({
    queryKey: ["catalog", "card-members", product.id],
    queryFn: () => cardMembers(product),
    staleTime: MEMBERS_STALE_MILLISECONDS,
  });
