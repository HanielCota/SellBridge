import { billingRules } from "@/features/billing/billing-config.server";
import {
  requestDescriptionResend,
  countRecentUnitsSold,
  getSellableCatalogProduct,
  listListingCards,
  listStoreConnections,
  countShopeeBannedListings,
  resetListingErrorsForRetry,
  storesListingProduct,
  updateUnpublishedListingTitle,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import {
  createListingSchema,
  listingPriceCentsSchema,
  listingsSearchSchema,
  listingTitleSchema,
  MAX_LISTING_BATCH,
} from "@sellbridge/shared/schemas";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "@/lib/server/database";
import { requestStockSync } from "@/lib/server/stock-sync";
import { tenantMiddleware } from "@/lib/server/middleware";
import {
  createListingForTenant,
  setListingsPausedForTenant,
  updateListingPriceForTenant,
} from "./listing-commands.server";
import { withResellerPrices } from "@/features/supplier-payments/reseller-price.server";
import { putOwnCoverForTenant } from "@/features/own-cover/listing-own-cover.server";
import { ownCoverFileSchema } from "@/features/own-cover/own-cover-key";
import { resumeReconnectedStoreForTenant } from "./listing-resume.server";
import { chooseNewListingStores } from "./new-listing-stores";
import { enqueueTargets } from "./publish-listing.server";
import { notifySupplierOfRefusal } from "./supplier-refusal-notice.server";

export const getNewListingData = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(z.object({ productId: z.uuid() }))
  .handler(async ({ context, data }) => {
    const [catalogProduct, stores, listedOn, unitsByProduct] = await Promise.all([
      getSellableCatalogProduct(database, data.productId, context.tenantId),
      listStoreConnections(database, context.tenantId),
      storesListingProduct(database, context.tenantId, data.productId),
      countRecentUnitsSold(database, [data.productId]),
    ]);
    const [pricedProduct = catalogProduct] = await withResellerPrices([catalogProduct]);
    const product = {
      ...pricedProduct,
      recentUnitsSold: unitsByProduct.get(catalogProduct.id) ?? 0,
    };
    // One listing per product and store: a store that already sells it is shown, not offered.
    const listedIds = new Set(listedOn.map((store) => store.storeId));
    return { product, ...chooseNewListingStores(product, stores, listedIds) };
  });

export const createListing = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(createListingSchema)
  .handler(async ({ context, data }) =>
    createListingForTenant(context.tenantId, {
      productId: data.supplierProductId,
      title: data.title,
      description: data.description,
      priceCents: data.priceCents,
      storeConnectionIds: data.storeConnectionIds,
      aiPhotos: data.aiPhotos,
      ownCoverFile: data.ownCoverFile,
      shopeeAttributeAnswers: data.shopeeAttributeAnswers,
    }),
  );

export const listListings = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(listingsSearchSchema)
  .handler(async ({ context, data }) => {
    const page = await listListingCards(
      database,
      context.tenantId,
      { status: data.status, search: data.query, sort: data.sort },
      { page: data.page, pageSize: data.pageSize },
    );
    return { ...page, items: await withResellerPrices(page.items) };
  });

const listingIdsSchema = z.object({
  listingIds: z.array(z.uuid()).min(1).max(MAX_LISTING_BATCH),
});

async function retryForTenant(tenantId: string, listingIds: readonly string[]) {
  const bannedLeftOut = await countShopeeBannedListings(database, tenantId, listingIds);
  const targetIds = await resetListingErrorsForRetry(database, tenantId, listingIds, {
    billing: billingRules(),
  });
  await enqueueTargets(tenantId, targetIds);
  logger.info("listing.retry_requested", { tenantId, targets: targetIds.length, bannedLeftOut });
  return { retried: targetIds.length, bannedLeftOut };
}

/** Puts every failed store of the chosen listings back in the publishing queue. */
export const retryListings = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(listingIdsSchema)
  .handler(async ({ context, data }) => retryForTenant(context.tenantId, data.listingIds));

/** "Enviar minha foto": the listing waiting for a cover gets the reseller's and publishes. */
export const publishWithOwnCover = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ listingId: z.uuid(), productId: z.uuid(), fileName: ownCoverFileSchema }))
  .handler(async ({ context, data }) => {
    await putOwnCoverForTenant(context.tenantId, data);
    return retryForTenant(context.tenantId, [data.listingId]);
  });

/**
 * "Corrigir título": a listing no marketplace took gets the reseller's new title and goes back
 * to the queue with it, since the retry publishes the listing's own title, not the product's.
 */
export const retitleAndRetryListingFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ listingId: z.uuid(), title: listingTitleSchema }))
  .handler(async ({ context, data }) => {
    await updateUnpublishedListingTitle(database, context.tenantId, data);
    logger.info("listing.title_corrected", {
      tenantId: context.tenantId,
      listingId: data.listingId,
    });
    return retryForTenant(context.tenantId, [data.listingId]);
  });

/**
 * "Reenviar descrição": the chosen listings whose description the marketplace refused go back to
 * the automatic resends, and the sync runs now instead of in up to 15 minutes (13.b).
 */
export const resendDescriptions = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(listingIdsSchema)
  .handler(async ({ context, data }) => {
    const resent = await requestDescriptionResend(database, context.tenantId, data.listingIds);
    if (resent > 0) {
      await requestStockSync("listing.description_resend_deferred");
    }
    logger.info("listing.description_resend_requested", { tenantId: context.tenantId, resent });
    return { resent };
  });

/** Pauses (zero stock on the marketplace) or resumes the chosen listings. */
export const setListingsPausedFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(listingIdsSchema.extend({ paused: z.boolean() }))
  .handler(async ({ context, data }) =>
    setListingsPausedForTenant(context.tenantId, data.listingIds, data.paused),
  );

/**
 * After reconnecting a store: resumes what its disconnection paused, when the price still pays.
 * The marketplaces get the stock back now, not at the next scheduled sync.
 */
export const resumeReconnectedStoreFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ storeConnectionId: z.uuid() }))
  .handler(async ({ context, data }) => {
    const outcome = await resumeReconnectedStoreForTenant(context.tenantId, data.storeConnectionId);
    if (outcome.changed > 0) {
      await requestStockSync("listing.sync_deferred");
    }
    return outcome;
  });

/** The repository rejects a price at or below cost, the same rule `createListing` applies. */
export const updateListingPriceFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ listingId: z.uuid(), priceCents: listingPriceCentsSchema }))
  .handler(async ({ context, data }) => {
    await updateListingPriceForTenant(context.tenantId, data.listingId, data.priceCents);
    return { ok: true };
  });

/** "Avisar o fornecedor": tells the supplier what its catalog lacks for this refused listing. */
export const notifySupplierOfRefusalFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ listingId: z.uuid() }))
  .handler(async ({ context, data }) => {
    const { notifiedAt } = await notifySupplierOfRefusal({
      tenantId: context.tenantId,
      userId: context.userId,
      listingId: data.listingId,
    });
    return { notifiedAt: notifiedAt.toISOString() };
  });
