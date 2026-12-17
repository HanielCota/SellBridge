import {
  getPublishBatchStatus,
  getSellableCombinations,
  getSellableModelMembers,
  getSellableProducts,
  listStoreCatalog,
  listStoresListingProducts,
  type SellableCatalogProduct,
} from "@sellbridge/database/repositories";
import type { FeeChannel } from "@sellbridge/shared/channel-fees";
import {
  type BulkPublishDraft,
  type BulkPublishSkip,
  planBulkPublish,
} from "@sellbridge/shared/bulk-publish-plan";
import { validationError } from "@sellbridge/shared/errors";
import { assertBatchKeepsMargin, type FeeSchedule } from "@sellbridge/shared/fee-model";
import type { ListingGroupInput } from "@sellbridge/shared/listing-grouping";
import { estimatePublishProgress } from "@sellbridge/shared/publish-progress";
import {
  bulkPublishProgressSchema,
  bulkPublishSchema,
  catalogLooseGroupMembersSchema,
  catalogModelMembersSchema,
  listingPriceCentsSchema,
  type PriceRule,
  sellableCatalogSearchSchema,
} from "@sellbridge/shared/schemas";
import { MARKETPLACE_LABELS } from "@sellbridge/marketplaces";
import { createServerFn } from "@tanstack/react-start";
import {
  assertConnectedStores,
  assertStoresSellSuppliers,
  publishListings,
} from "@/features/listings/publish-listing.server";
import { bulkPriceCents, unreachableMarginMessage } from "@/features/catalog/bulk-price";
import {
  assertCombinationsNotMixed,
  assertListingGroups,
  sellableGroups,
  splitGroupedDrafts,
  splitModelGroups,
} from "@/features/catalog/bulk-listing-groups";
import { publishModelGroups } from "@/features/catalog/model-batch.server";
import { publishGroupedBatch } from "@/features/catalog/bulk-listing-groups.server";
import { BULK_SKIP_REASONS } from "@/features/catalog/bulk-skip-reasons";
import type { SaleChannels } from "@/features/listings/profit";
import { feeScheduleFrom } from "@/features/reports/fee-schedule";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { tenantMiddleware } from "@/lib/server/middleware";
import { withCatalogResellerPrices } from "./catalog-prices.server";
import { productGridEnabled } from "@/lib/server/product-grid-switch";

/** One list with every product the tenant can sell, plus what the filters and publishing need. */
export const getSellableCatalog = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(sellableCatalogSearchSchema)
  .handler(async ({ context, data }) => {
    // The store and its suppliers are decided here (MVP function 1): a store id from the URL that
    // is not one of the account's own is ignored, and a store without a supplier lists nothing.
    const catalog = await listStoreCatalog(
      database,
      context.tenantId,
      {
        storeId: data.store,
        supplierId: data.supplier,
        filters: {
          includeModels: productGridEnabled(),
          search: data.query,
          categorySlug: data.category,
          inStockOnly: data.inStock,
          unpublishedOnly: data.unpublished,
          sort: data.sort,
        },
      },
      { page: data.page, pageSize: data.pageSize },
    );
    return {
      products: {
        ...catalog.products,
        items: await withCatalogResellerPrices(catalog.products.items),
      },
      categories: catalog.categories,
      scope: catalog.scope,
      suppliers: catalog.suppliers,
      pausedSuppliers: catalog.pausedSuppliers,
      supplierFilter: catalog.supplierFilter,
      /** The store picker: every store that still counts, and whether it has a supplier yet. */
      scopeStores: catalog.stores.map((store) => ({
        id: store.id,
        shopName: store.shopName,
        marketplace: store.marketplace,
        marketplaceLabel: MARKETPLACE_LABELS[store.marketplace],
        hasSupplier: store.supplierIds.length > 0,
      })),
      // Bulk publishing still goes only to connected stores (and checks their suppliers).
      stores: catalog.stores
        .filter((store) => store.status === "connected")
        .map((store) => ({
          id: store.id,
          shopName: store.shopName,
          marketplace: store.marketplace,
          supplierIds: store.supplierIds,
        })),
    };
  });

/** The colours and sizes behind the model cards she picked, published together as one listing. */
export const getCatalogModelMembers = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(catalogModelMembersSchema)
  .handler(async ({ context, data }) =>
    productGridEnabled()
      ? await withCatalogResellerPrices(
          await getSellableModelMembers(database, context.tenantId, data.modelIds),
        )
      : [],
  );

/** The loose colours and sizes behind the cards she picked that join them, as one listing each. */
export const getCatalogLooseGroupMembers = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(catalogLooseGroupMembersSchema)
  .handler(async ({ context, data }) =>
    productGridEnabled()
      ? await withCatalogResellerPrices(
          await getSellableProducts(database, context.tenantId, data.productIds),
        )
      : [],
  );

/** The model of each grid combination in the batch, by product. */
function modelsOfCombinations(combinations: readonly SellableCatalogProduct[]) {
  return new Map(
    combinations.flatMap((combination) =>
      combination.model === null
        ? []
        : [[combination.id, { modelId: combination.model.id, title: combination.title }] as const],
    ),
  );
}

/** The batch's products (grid combinations included) and the stores already listing them. */
async function loadBatch(tenantId: string, requestedIds: readonly string[]) {
  const [singles, combinations, listedStores] = await Promise.all([
    getSellableProducts(database, tenantId, requestedIds),
    productGridEnabled() ? getSellableCombinations(database, tenantId, requestedIds) : [],
    listStoresListingProducts(database, tenantId, requestedIds),
  ]);
  const priced = await withCatalogResellerPrices([...singles, ...combinations]);
  const pricedCombinations = priced.slice(singles.length);
  return { products: priced, combinations: pricedCombinations, listedStores };
}

/**
 * Checked before anything is written, so one product priced out of range cannot leave the batch
 * half published.
 */
function assertPricesInRange(drafts: readonly { title: string; priceCents: number }[]): void {
  const outOfRange = drafts.find(
    (draft) => !listingPriceCentsSchema.safeParse(draft.priceCents).success,
  );
  if (outOfRange) {
    throw validationError(
      `O preço de "${outOfRange.title}" ficaria acima de R$ 1.000.000,00. Ajuste a regra de preço.`,
    );
  }
}

/**
 * Prices the batch under its rule: the loose drafts (checked against the profit floor here) and
 * every combination of the model cards (checked by the grid publish itself).
 */
function priceBatch(input: {
  drafts: readonly BulkPublishDraft[];
  modelProductIds: readonly string[];
  productsById: ReadonlyMap<string, SellableCatalogProduct>;
  rules: { shared: PriceRule; overrides: Readonly<Record<string, PriceRule>> | undefined };
  channels: readonly FeeChannel[];
}) {
  const schedule = feeScheduleFrom(environment);
  const pricing = { schedule, channels: saleChannelsOfBatch(input.channels) };
  const drafts = priceDrafts(input.drafts, input.productsById, input.rules, pricing);
  const modelPrices = priceDrafts(
    input.modelProductIds.map((productId) => ({
      supplierProductId: productId,
      title: input.productsById.get(productId)?.title ?? "",
    })),
    input.productsById,
    input.rules,
    pricing,
  );
  assertPricesInRange([...drafts, ...modelPrices]);
  // Same floor as one listing at a time: no product of the batch may lose money after fees.
  assertBatchKeepsMargin(
    drafts.flatMap((draft) => {
      const product = input.productsById.get(draft.supplierProductId);
      return product === undefined
        ? []
        : [{ ...draft, costCents: product.costCents, weightGrams: product.weightGrams }];
    }),
    schedule,
    input.channels,
  );
  return { drafts, modelPrices };
}

/** The batch's products outside model cards: one listing each, or joined by name. */
async function publishLooseDrafts(
  tenantId: string,
  drafts: readonly (BulkPublishDraft & { priceCents: number })[],
  groups: readonly ListingGroupInput[],
): Promise<string[]> {
  if (drafts.length === 0) {
    return [];
  }
  if (groups.length === 0) {
    return await publishListings(tenantId, [...drafts]);
  }
  return await publishGroupedBatch(tenantId, splitGroupedDrafts(drafts, groups));
}

/** Nothing in the batch can go out: the reseller reads why, product by product. */
function nothingToPublish(skipped: readonly BulkPublishSkip[]): never {
  const named = skipped
    .slice(0, 3)
    .map((skip) => `"${skip.title ?? "produto"}" (${BULK_SKIP_REASONS[skip.reason]})`)
    .join(", ");
  throw validationError(`Nenhum produto pode ser publicado: ${named}.`);
}

/** The channels of the batch's stores; the schema already asks for at least one store. */
function saleChannelsOfBatch(channels: readonly FeeChannel[]): SaleChannels {
  const [firstChannel, ...otherChannels] = channels;
  if (firstChannel === undefined) {
    throw validationError("Escolha pelo menos uma loja para publicar");
  }
  return [firstChannel, ...otherChannels];
}

/** Each draft with its price under the batch's rules; a margin out of reach stops the batch. */
function priceDrafts<Draft extends { supplierProductId: string }>(
  drafts: readonly Draft[],
  products: ReadonlyMap<string, SellableCatalogProduct>,
  rules: { shared: PriceRule; overrides: Readonly<Record<string, PriceRule>> | undefined },
  pricing: { schedule: FeeSchedule; channels: SaleChannels },
): (Draft & { priceCents: number })[] {
  return drafts.flatMap((draft) => {
    const product = products.get(draft.supplierProductId);
    if (product === undefined) {
      return [];
    }
    const rule = rules.overrides?.[product.id] ?? rules.shared;
    const priceCents = bulkPriceCents(product, rule, pricing.schedule, pricing.channels);
    if (priceCents !== null) {
      return [{ ...draft, priceCents }];
    }
    if (rule.kind !== "margin") {
      throw new Error(`No price for the "${rule.kind}" rule of product ${product.id}`);
    }
    throw validationError(unreachableMarginMessage(product.title, rule.percent));
  });
}

/**
 * Publishes many catalog products at once with one price rule, by the rules of publishing one
 * at a time (title, description, stock). Products that cannot go out are skipped and named
 * with the reason, so running it twice does not duplicate listings and nothing is hidden.
 */
export const publishProductsInBulk = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(bulkPublishSchema)
  .handler(async ({ context, data }) => {
    const { storeIds, channels } = await assertConnectedStores(
      context.tenantId,
      data.storeConnectionIds,
    );
    const requestedIds = [...new Set(data.productIds)];
    const { products, combinations, listedStores } = await loadBatch(
      context.tenantId,
      requestedIds,
    );
    await assertStoresSellSuppliers(
      context.tenantId,
      storeIds,
      products.map((product) => product.supplierId),
    );
    const productsById = new Map(products.map((product) => [product.id, product]));
    const groups = sellableGroups(data.groups ?? [], new Set(data.productIds), productsById);
    assertListingGroups(groups, productsById);
    const modelByProduct = modelsOfCombinations(combinations);
    assertCombinationsNotMixed(groups, modelByProduct);
    const { modelGroups, otherGroups } = splitModelGroups(groups, modelByProduct);
    const inModels = new Set(modelGroups.flatMap((group) => group.productIds));
    const plan = planBulkPublish({
      requestedIds: data.productIds.filter((productId) => !inModels.has(productId)),
      products: products.filter((product) => !inModels.has(product.id)),
      storeIds,
      listedStores,
      safetyUnits: environment.STOCK_SAFETY_UNITS,
    });
    if (plan.drafts.length === 0 && modelGroups.length === 0) {
      nothingToPublish(plan.skipped);
    }
    const { drafts, modelPrices } = priceBatch({
      drafts: plan.drafts,
      modelProductIds: [...inModels],
      productsById,
      rules: { shared: data.priceRule, overrides: data.priceOverrides },
      channels,
    });
    const fromModels = await publishModelGroups(context.tenantId, {
      groups: modelGroups,
      priceOf: new Map(modelPrices.map((entry) => [entry.supplierProductId, entry.priceCents])),
      storeConnectionIds: data.storeConnectionIds,
    });
    const targetIds = [
      ...fromModels.targetIds,
      ...(await publishLooseDrafts(context.tenantId, drafts, otherGroups)),
    ];
    return {
      published: drafts.length + fromModels.published,
      skipped: [...plan.skipped, ...fromModels.skipped],
      targetIds,
    };
  });

/** Where the marketplace jobs of a bulk publication stand, with the time left (item 14.b). */
export const getBulkPublishProgress = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(bulkPublishProgressSchema)
  .handler(async ({ context, data }) => {
    const status = await getPublishBatchStatus(database, context.tenantId, data.targetIds);
    const progress = estimatePublishProgress({
      total: status.total,
      finished: status.published + status.failed,
      startedAt: status.startedAt,
      lastFinishedAt: status.lastFinishedAt,
    });
    return {
      published: status.published,
      failed: status.failed,
      pending: status.pending,
      progress,
    };
  });
