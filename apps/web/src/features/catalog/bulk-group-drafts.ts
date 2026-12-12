import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import {
  bulkListingSlots,
  type ListingGroupInput,
  listingGroupProblems,
  planListingGroups,
  type SelectedProduct,
} from "@sellbridge/shared/listing-grouping";
import { sortSizeNames } from "@sellbridge/shared/product-grid";
import { type GroupingProblems, MIN_GROUPING_PRODUCTS } from "@sellbridge/shared/product-grouping";

const PHOTO_POINTS = 3;
const DESCRIPTION_POINTS = 5;

/** What the reseller changes on one suggested listing before publishing. */
export interface GroupDraft {
  readonly key: string;
  /** False: every product of the suggestion goes out as its own listing, as before. */
  readonly joined: boolean;
  /** The supplier already made it one product (a model card): nothing for her to confirm. */
  readonly fromModel: boolean;
  readonly title: string;
  readonly mainProductId: string;
  /** In the suggestion's order. */
  readonly products: readonly GroupDraftProduct[];
}

export interface GroupDraftProduct {
  readonly productId: string;
  readonly checked: boolean;
  readonly color: string;
  readonly size: string;
}

const NO_PROBLEMS: GroupingProblems = { general: [], byProduct: {} };

function completenessOf(product: SellableCatalogProduct): number {
  return (
    product.imageUrls.length * PHOTO_POINTS +
    (product.description.trim() === "" ? 0 : DESCRIPTION_POINTS)
  );
}

/** A catalogue product as the name grouping reads it. */
export function groupingCandidateOf(product: SellableCatalogProduct): SelectedProduct {
  return {
    id: product.id,
    sku: product.sku,
    title: product.title,
    supplierId: product.supplierId,
    categoryId: product.categorySlug,
    completeness: completenessOf(product),
  };
}

/** The combinations of one model in colour then size order, the order buyers read them. */
export function inGridOrder(members: readonly SellableCatalogProduct[]): SellableCatalogProduct[] {
  const sizes = sortSizeNames([...new Set(members.flatMap((member) => member.size ?? []))]);
  const sizeRank = (member: SellableCatalogProduct) =>
    member.size === null ? -1 : sizes.indexOf(member.size);
  return members.toSorted(
    (first, second) =>
      (first.color ?? "").localeCompare(second.color ?? "", "pt-BR") ||
      sizeRank(first) - sizeRank(second),
  );
}

function modelGroupDraft(members: readonly SellableCatalogProduct[]): GroupDraft | null {
  const [first] = members;
  if (first?.model == null || members.length < MIN_GROUPING_PRODUCTS) {
    return null;
  }
  const ordered = inGridOrder(members);
  const main = ordered.toSorted((left, right) => completenessOf(right) - completenessOf(left))[0];
  return {
    key: `model:${first.model.id}`,
    joined: true,
    fromModel: true,
    title: first.model.title,
    mainProductId: main?.id ?? first.id,
    products: ordered.map((member) => ({
      productId: member.id,
      checked: true,
      color: member.color ?? "",
      size: member.size ?? "",
    })),
  };
}

/**
 * The listings the batch starts with, each joined: one per model card she picked, then the ones
 * the system suggests from the names of the other products.
 */
export function initialGroupDrafts(products: readonly SellableCatalogProduct[]): GroupDraft[] {
  const byModel = new Map<string, SellableCatalogProduct[]>();
  for (const product of products) {
    if (product.model === null) {
      continue;
    }
    const members = byModel.get(product.model.id) ?? [];
    members.push(product);
    byModel.set(product.model.id, members);
  }
  const fromModels = [...byModel.values()].flatMap((members) => modelGroupDraft(members) ?? []);
  const loose = products.filter((product) => product.model === null);
  return [...fromModels, ...suggestedGroupDrafts(loose)];
}

function suggestedGroupDrafts(products: readonly SellableCatalogProduct[]): GroupDraft[] {
  return planListingGroups(products.map(groupingCandidateOf)).groups.map((group) => ({
    key: group.key,
    joined: true,
    fromModel: false,
    title: group.title,
    mainProductId: group.mainProductId,
    products: group.products.map(({ product, color, size }) => ({
      productId: product.id,
      checked: true,
      color: color ?? "",
      size: size ?? "",
    })),
  }));
}

function optionOrNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function checkedProducts(draft: GroupDraft): GroupDraftProduct[] {
  return draft.joined ? draft.products.filter((product) => product.checked) : [];
}

function mainProductOf(draft: GroupDraft, checked: readonly GroupDraftProduct[]): string {
  const keepsMain = checked.some((product) => product.productId === draft.mainProductId);
  return keepsMain ? draft.mainProductId : (checked[0]?.productId ?? draft.mainProductId);
}

/** The server's own checks, run as she types, so "Continuar" says why it waits. */
export function groupDraftProblems(
  draft: GroupDraft,
  products: ReadonlyMap<string, SellableCatalogProduct>,
): GroupingProblems {
  if (!draft.joined) {
    return NO_PROBLEMS;
  }
  const checked = checkedProducts(draft);
  return listingGroupProblems({
    title: draft.title,
    mainProductId: mainProductOf(draft, checked),
    products: checked.flatMap((entry) => {
      const product = products.get(entry.productId);
      if (product === undefined) {
        return [];
      }
      return [
        {
          productId: entry.productId,
          sku: product.sku,
          supplierId: product.supplierId,
          categoryId: product.categorySlug,
          color: optionOrNull(entry.color),
          size: optionOrNull(entry.size),
        },
      ];
    }),
  });
}

/** What is sent: the joined listings with the products she kept, and nothing else. */
export function confirmedGroups(drafts: readonly GroupDraft[]): ListingGroupInput[] {
  return drafts.flatMap((draft) => {
    const checked = checkedProducts(draft);
    if (checked.length < MIN_GROUPING_PRODUCTS) {
      return [];
    }
    return [
      {
        title: draft.title.trim(),
        mainProductId: mainProductOf(draft, checked),
        products: checked.map((product) => ({
          productId: product.productId,
          color: optionOrNull(product.color),
          size: optionOrNull(product.size),
        })),
      },
    ];
  });
}

/**
 * How many listings the batch makes on the chosen stores, as the plan counts them: a grouped
 * listing is one on each Shopee store and one per product on Mercado Livre.
 */
export function plannedListings(input: {
  productIds: readonly string[];
  groups: readonly ListingGroupInput[];
  stores: readonly { id: string; marketplace: string }[];
}): number {
  const storeConnectionIds = input.stores.map((store) => store.id);
  const shopee = new Set(
    input.stores.filter((store) => store.marketplace === "shopee").map((store) => store.id),
  );
  const grouped = new Set(
    input.groups.flatMap((group) => group.products.map((product) => product.productId)),
  );
  return bulkListingSlots({
    singles: input.productIds
      .filter((productId) => !grouped.has(productId))
      .map(() => ({ storeConnectionIds })),
    groups: input.groups.map((group) => group.products.map(() => ({ storeConnectionIds }))),
    isShopee: (storeId) => shopee.has(storeId),
  });
}

/** Whether any product of the listing already has a size: when none has, the field stays hidden. */
export function groupHasSizes(products: readonly GroupDraftProduct[]): boolean {
  return products.some((entry) => entry.size.trim() !== "");
}
