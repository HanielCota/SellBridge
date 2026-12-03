import {
  getPublishBatchStatus,
  getSellableProducts,
  listStoreCatalog,
  listStoresListingProducts,
  type SellableCatalogProduct,
} from "@sellbridge/database/repositories";
import type { FeeChannel } from "@sellbridge/shared/channel-fees";
import { type BulkPublishSkip, planBulkPublish } from "@sellbridge/shared/bulk-publish-plan";
import { validationError } from "@sellbridge/shared/errors";
import { assertBatchKeepsMargin, type FeeSchedule } from "@sellbridge/shared/fee-model";
import { estimatePublishProgress } from "@sellbridge/shared/publish-progress";
import {
  bulkPublishProgressSchema,
  bulkPublishSchema,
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
  assertListingGroups,
  sellableGroups,
  splitGroupedDrafts,
} from "@/features/catalog/bulk-listing-groups";
import { publishGroupedBatch } from "@/features/catalog/bulk-listing-groups.server";
import { BULK_SKIP_REASONS } from "@/features/catalog/bulk-skip-reasons";
import type { SaleChannels } from "@/features/listings/profit";
import { feeScheduleFrom } from "@/features/reports/fee-schedule";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { tenantMiddleware } from "@/lib/server/middleware";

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
      products: catalog.products,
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
    const [products, listedStores] = await Promise.all([
      getSellableProducts(database, context.tenantId, requestedIds),
      listStoresListingProducts(database, context.tenantId, requestedIds),
    ]);
    await assertStoresSellSuppliers(
      context.tenantId,
      storeIds,
      products.map((product) => product.supplierId),
    );
    const productsById = new Map(products.map((product) => [product.id, product]));
    const groups = sellableGroups(data.groups ?? [], new Set(data.productIds), productsById);
    assertListingGroups(groups, productsById);
    const plan = planBulkPublish({
      requestedIds: data.productIds,
      products,
      storeIds,
      listedStores,
      safetyUnits: environment.STOCK_SAFETY_UNITS,
    });
    if (plan.drafts.length === 0) {
      nothingToPublish(plan.skipped);
    }
    const schedule = feeScheduleFrom(environment);
    const drafts = priceDrafts(
      plan.drafts,
      productsById,
      { shared: data.priceRule, overrides: data.priceOverrides },
      { schedule, channels: saleChannelsOfBatch(channels) },
    );
    // Checked before anything is written, so one product priced out of range cannot leave
    // the batch half published.
    const outOfRange = drafts.find(
      (draft) => !listingPriceCentsSchema.safeParse(draft.priceCents).success,
    );
    if (outOfRange) {
      throw validationError(
        `O preço de "${outOfRange.title}" ficaria acima de R$ 1.000.000,00. Ajuste a regra de preço.`,
      );
    }
    // Same floor as one listing at a time: no product of the batch may lose money after fees.
    assertBatchKeepsMargin(
      drafts.flatMap((draft) => {
        const product = productsById.get(draft.supplierProductId);
        return product === undefined
          ? []
          : [{ ...draft, costCents: product.costCents, weightGrams: product.weightGrams }];
      }),
      schedule,
      channels,
    );
    const targetIds =
      groups.length === 0
        ? await publishListings(context.tenantId, drafts)
        : await publishGroupedBatch(context.tenantId, splitGroupedDrafts(drafts, groups));
    return { published: drafts.length, skipped: plan.skipped, targetIds };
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
