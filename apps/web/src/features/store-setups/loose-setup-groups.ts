import { isOutOfStock } from "@sellbridge/shared/bulk-publish-plan";
import { listingGroupProblems } from "@sellbridge/shared/listing-grouping";
import { suggestGroupings } from "@sellbridge/shared/product-grouping";
import { fitListingTitle } from "@sellbridge/shared/schemas";

/** A supplier product outside any grid, as the automatic setup reads it. */
export interface LooseProduct {
  id: string;
  sku: string;
  title: string;
  categoryId: string | null;
  stock: number;
}

export interface LooseSetupGroup {
  /** The planned product the group is published under. */
  leaderId: string;
  title: string;
  members: { productId: string; color: string | null; size: string | null }[];
}

export interface LooseSetupPlan {
  /** By the planned product that publishes the group. */
  groups: ReadonlyMap<string, LooseSetupGroup>;
  /** A planned product whose group another planned product already publishes, to its leader. */
  followers: ReadonlyMap<string, string>;
}

function hasProblems(group: LooseSetupGroup, products: ReadonlyMap<string, LooseProduct>) {
  const problems = listingGroupProblems({
    title: group.title,
    mainProductId: group.leaderId,
    products: group.members.map(({ productId, color, size }) => ({
      productId,
      sku: products.get(productId)?.sku ?? "",
      // One supplier by construction: the candidates come from the plan's supplier.
      supplierId: "",
      categoryId: products.get(productId)?.categoryId ?? null,
      color,
      size,
    })),
  });
  return (
    problems.general.length > 0 ||
    Object.values(problems.byProduct).some((messages) => messages.length > 0)
  );
}

/**
 * A supplier that registered each size and colour as its own product ("Chinelo - Azul 36",
 * "Chinelo - Azul 37") would get one Shopee item per size. Each planned product that looks like
 * one size or colour of a model goes out with its siblings in stock as one item with variations,
 * by the same reading the supplier's grouping screen suggests: the name before the colour and
 * size, the category and the start of the SKU. A group that breaks a listing rule (for example,
 * more options than Shopee takes) is left out, and its product is published alone as before.
 */
export function planLooseSetupGroups(
  plannedIds: readonly string[],
  candidates: readonly LooseProduct[],
  safetyUnits: number,
): LooseSetupPlan {
  const inStock = candidates.filter(({ stock }) => !isOutOfStock(stock, safetyUnits));
  const products = new Map(inStock.map((product) => [product.id, product]));
  const suggestions = suggestGroupings(inStock.map((product) => ({ ...product, completeness: 0 })));
  const suggestionOf = new Map(
    suggestions.flatMap((suggestion) =>
      suggestion.products.map(({ product }) => [product.id, suggestion] as const),
    ),
  );
  const groups = new Map<string, LooseSetupGroup>();
  const followers = new Map<string, string>();
  const leaderOf = new Map<string, string>();
  for (const plannedId of plannedIds) {
    const suggestion = suggestionOf.get(plannedId);
    if (suggestion === undefined || groups.has(plannedId) || followers.has(plannedId)) {
      continue;
    }
    const leader = leaderOf.get(suggestion.key);
    if (leader !== undefined) {
      followers.set(plannedId, leader);
      continue;
    }
    const group = {
      leaderId: plannedId,
      title: fitListingTitle(suggestion.modelTitle),
      members: suggestion.products.map(({ product, color, size }) => ({
        productId: product.id,
        color,
        size,
      })),
    };
    if (hasProblems(group, products)) {
      continue;
    }
    groups.set(plannedId, group);
    leaderOf.set(suggestion.key, plannedId);
  }
  return { groups, followers };
}
