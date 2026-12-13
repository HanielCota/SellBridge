import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { planListingGroups } from "@sellbridge/shared/listing-grouping";
import { groupingCandidateOf } from "./bulk-group-drafts";

function distinctCount(values: readonly (string | null)[]): number {
  const keys = values.flatMap((value) => (value === null ? [] : [value.trim().toLowerCase()]));
  return new Set(keys).size;
}

/**
 * The members of a card joining loose colours and sizes, dressed as one model's combinations, so
 * the publish window picks them by colour and size like a grid (decision of 12/12/2026). The model
 * lives only on screen: the server knows them as loose products and publishes the colours she
 * keeps as one listing of products joined by name. When the names do not read as one model's
 * options, the members go back as they came and the window asks her to confirm the group.
 */
export function looseMembersAsModel(
  card: SellableCatalogProduct,
  members: readonly SellableCatalogProduct[],
): SellableCatalogProduct[] {
  const group = card.looseGroup;
  const plan = planListingGroups(members.map(groupingCandidateOf));
  const [only] = plan.groups;
  if (group == null || plan.groups.length !== 1 || only?.products.length !== members.length) {
    return [...members];
  }
  const options = new Map(only.products.map((entry) => [entry.product.id, entry]));
  const colors = only.products.map((entry) => entry.color);
  const sizes = only.products.map((entry) => entry.size);
  const model = {
    id: `loose:${card.id}`,
    title: only.title,
    options: members.length,
    colors: distinctCount(colors),
    sizes: distinctCount(sizes),
    stock: group.stock,
    minCostCents: group.minCostCents,
    maxCostCents: group.maxCostCents,
    imageUrls: card.imageUrls,
    colorNames: [...new Set(colors.flatMap((color) => (color === null ? [] : [color])))],
  };
  return members.map((member) => ({
    ...member,
    model,
    color: options.get(member.id)?.color ?? null,
    size: options.get(member.id)?.size ?? null,
  }));
}
