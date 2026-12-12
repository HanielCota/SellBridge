import { validationError } from "@sellbridge/shared/errors";
import {
  type ListingGroupInput,
  type ListingGroupProduct,
  listingGroupProblems,
} from "@sellbridge/shared/listing-grouping";
import { MIN_GROUPING_PRODUCTS } from "@sellbridge/shared/product-grouping";

/** What a confirmed group needs to know about each of its products. */
export interface GroupableProduct {
  id: string;
  sku: string;
  title: string;
  supplierId: string;
  /** Products of one category only go together; the slug identifies it as well as the id. */
  categorySlug: string | null;
}

interface PublishDraft {
  supplierProductId: string;
}

export interface GroupedDraft<Draft extends PublishDraft> {
  title: string;
  drafts: (Draft & { color: string | null; size: string | null })[];
}

export interface SplitDrafts<Draft extends PublishDraft> {
  /** Each one goes out as its own listing, as before. */
  singles: Draft[];
  groups: GroupedDraft<Draft>[];
}

function assertSelected(groups: readonly ListingGroupInput[], requestedIds: ReadonlySet<string>) {
  const outside = groups
    .flatMap((group) => group.products)
    .some(({ productId }) => !requestedIds.has(productId));
  if (outside) {
    throw validationError(
      "Um dos produtos do anúncio agrupado não está na seleção. Feche e selecione de novo.",
    );
  }
}

/**
 * The confirmed groups trimmed to the products still sellable: a product that left the catalog
 * meanwhile is skipped as in any batch, and a group left with a single product goes out alone.
 *
 * @throws {AppError} VALIDATION when a group names a product the reseller did not select.
 */
export function sellableGroups(
  groups: readonly ListingGroupInput[],
  requestedIds: ReadonlySet<string>,
  products: ReadonlyMap<string, GroupableProduct>,
): ListingGroupInput[] {
  assertSelected(groups, requestedIds);
  return groups.flatMap((group) => {
    const kept = group.products.filter(({ productId }) => products.has(productId));
    const [first] = kept;
    if (first === undefined || kept.length < MIN_GROUPING_PRODUCTS) {
      return [];
    }
    const keepsMain = kept.some(({ productId }) => productId === group.mainProductId);
    return [
      {
        ...group,
        products: kept,
        mainProductId: keepsMain ? group.mainProductId : first.productId,
      },
    ];
  });
}

function groupProducts(
  group: ListingGroupInput,
  products: ReadonlyMap<string, GroupableProduct>,
): ListingGroupProduct[] {
  return group.products.map(({ productId, color, size }) => {
    const product = products.get(productId);
    if (product === undefined) {
      throw new Error(`Grouped product ${productId} missing from the sellable products`);
    }
    return {
      productId,
      sku: product.sku,
      supplierId: product.supplierId,
      categoryId: product.categorySlug,
      color,
      size,
    };
  });
}

function firstProblem(
  group: ListingGroupInput,
  products: ReadonlyMap<string, GroupableProduct>,
): string | null {
  const problems = listingGroupProblems({
    title: group.title,
    mainProductId: group.mainProductId,
    products: groupProducts(group, products),
  });
  const [general] = problems.general;
  if (general !== undefined) {
    return general;
  }
  for (const [productId, messages] of Object.entries(problems.byProduct)) {
    const [message] = messages;
    if (message !== undefined) {
      return `${products.get(productId)?.title ?? "Produto"}: ${message}`;
    }
  }
  return null;
}

/**
 * Checks the groups the reseller confirmed against the products she selected, by the same rules
 * the screen shows. The message names the group, so she knows which card to fix.
 *
 * Run on `sellableGroups` first: every product of a group must be among `products`.
 *
 * @throws {AppError} VALIDATION when a product is in two groups, or a group breaks a grouping rule (title, one supplier and category, colour and size).
 */
export function assertListingGroups(
  groups: readonly ListingGroupInput[],
  products: ReadonlyMap<string, GroupableProduct>,
): void {
  const seen = new Set<string>();
  for (const group of groups) {
    for (const { productId } of group.products) {
      if (seen.has(productId)) {
        throw validationError(
          `"${products.get(productId)?.title ?? "Um produto"}" está em dois anúncios agrupados. Deixe em um só.`,
        );
      }
      seen.add(productId);
    }
    const problem = firstProblem(group, products);
    if (problem !== null) {
      throw validationError(`Anúncio "${group.title}": ${problem}`);
    }
  }
}

/**
 * Splits the batch's drafts into grouped listings and single ones. A group whose products were
 * mostly skipped (out of stock, already listed everywhere) and kept fewer than two goes out as
 * single listings instead.
 */
export function splitGroupedDrafts<Draft extends PublishDraft>(
  drafts: readonly Draft[],
  groups: readonly ListingGroupInput[],
): SplitDrafts<Draft> {
  const byProduct = new Map(drafts.map((draft) => [draft.supplierProductId, draft]));
  const grouped = new Set<string>();
  const result: GroupedDraft<Draft>[] = [];
  for (const group of groups) {
    const groupDrafts = group.products.flatMap(({ productId, color, size }) => {
      const draft = byProduct.get(productId);
      return draft === undefined ? [] : [{ ...draft, color, size }];
    });
    if (groupDrafts.length < MIN_GROUPING_PRODUCTS) {
      continue;
    }
    for (const draft of groupDrafts) {
      grouped.add(draft.supplierProductId);
    }
    result.push({ title: group.title, drafts: groupDrafts });
  }
  return {
    singles: drafts.filter((draft) => !grouped.has(draft.supplierProductId)),
    groups: result,
  };
}

/**
 * A grid's combinations go out only through their model: a group holding one may hold only
 * combinations of that same model.
 *
 * @param modelByProduct - The model of every requested product that belongs to a grid.
 * @throws {AppError} VALIDATION when a combination is joined with a product outside its model.
 */
export function assertCombinationsNotMixed(
  groups: readonly ListingGroupInput[],
  modelByProduct: ReadonlyMap<string, { modelId: string; title: string }>,
): void {
  for (const group of groups) {
    const models = new Set(
      group.products.map(({ productId }) => modelByProduct.get(productId)?.modelId ?? null),
    );
    if (models.size < 2) {
      continue;
    }
    const combination = group.products
      .map(({ productId }) => modelByProduct.get(productId))
      .find((entry) => entry !== undefined);
    throw validationError(
      `"${combination?.title ?? group.title}" é uma cor ou um tamanho de um modelo. Publique pelo card do modelo, sem juntar com outros produtos.`,
    );
  }
}

/** A model card's combinations, published through the supplier's grid. */
export interface ModelGroup {
  modelId: string;
  productIds: string[];
}

/** Combinations in no group, one model group each: a single kept size still goes by its grid. */
function looseModelGroups(
  placed: ReadonlySet<string>,
  modelByProduct: ReadonlyMap<string, { modelId: string }>,
): ModelGroup[] {
  const byModel = new Map<string, string[]>();
  for (const [productId, { modelId }] of modelByProduct) {
    if (placed.has(productId)) {
      continue;
    }
    const productIds = byModel.get(modelId) ?? [];
    productIds.push(productId);
    byModel.set(modelId, productIds);
  }
  return [...byModel].map(([modelId, productIds]) => ({ modelId, productIds }));
}

/**
 * Splits the confirmed groups into model cards (every product a combination of one model) and
 * the groups she joined by name. A combination sent outside any group (the only size she kept)
 * joins its model's card. Run after `assertCombinationsNotMixed`.
 */
export function splitModelGroups(
  groups: readonly ListingGroupInput[],
  modelByProduct: ReadonlyMap<string, { modelId: string }>,
): { modelGroups: ModelGroup[]; otherGroups: ListingGroupInput[] } {
  const modelGroups: ModelGroup[] = [];
  const otherGroups: ListingGroupInput[] = [];
  const placed = new Set<string>();
  for (const group of groups) {
    const modelId = modelByProduct.get(group.products[0]?.productId ?? "")?.modelId;
    if (modelId === undefined) {
      otherGroups.push(group);
      continue;
    }
    const productIds = group.products.map(({ productId }) => productId);
    for (const productId of productIds) {
      placed.add(productId);
    }
    modelGroups.push({ modelId, productIds });
  }
  return {
    modelGroups: [...modelGroups, ...looseModelGroups(placed, modelByProduct)],
    otherGroups,
  };
}
