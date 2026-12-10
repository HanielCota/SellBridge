import {
  resetListingErrorsForRetry,
  saveListingShopeeAnswers,
  saveListingShopeeCategory,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import { freeText, listingTitleSchema } from "@sellbridge/shared/schemas";
import {
  SHOPEE_CATEGORY_SEARCH_MAX_LENGTH,
  shopeeAttributeAnswersSchema,
  shopeeCategoryIdSchema,
} from "@sellbridge/shared/shopee-attributes";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "@/lib/server/database";
import { tenantMiddleware } from "@/lib/server/middleware";
import { billingRules } from "@/features/billing/billing-config.server";
import { enqueueTargets } from "./publish-listing.server";
import {
  listingShopeeCategories,
  listingShopeeQuestions,
  pickProductShopeeCategory,
  productShopeeCategories,
  productShopeeQuestions,
} from "./shopee-questions.server";

const categorySearchSchema = freeText().trim().min(1).max(SHOPEE_CATEGORY_SEARCH_MAX_LENGTH);
const productStoreSchema = z.object({ productId: z.uuid(), storeConnectionId: z.uuid() });

/** The publish screen: what Shopee asks for this product on the chosen Shopee store. */
export const getProductShopeeQuestions = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(
    z.object({ productId: z.uuid(), storeConnectionId: z.uuid(), title: listingTitleSchema }),
  )
  .handler(async ({ context, data }) => productShopeeQuestions(context.tenantId, data));

/**
 * The refused publication's card: what Shopee still asks before taking it, in the category the
 * reseller is picking when there is one.
 */
export const getListingShopeeQuestions = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(z.object({ listingId: z.uuid(), categoryId: shopeeCategoryIdSchema.optional() }))
  .handler(async ({ context, data }) =>
    listingShopeeQuestions(context.tenantId, data.listingId, data.categoryId ?? null),
  );

/** "Escolher categoria" on the refused card: the Shopee categories matching what was typed. */
export const getListingShopeeCategories = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(z.object({ listingId: z.uuid(), text: categorySearchSchema }))
  .handler(async ({ context, data }) => listingShopeeCategories(context.tenantId, data));

/** The publish screen's category search, when Shopee suggests no category for the product. */
export const getProductShopeeCategories = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(productStoreSchema.extend({ text: categorySearchSchema }))
  .handler(async ({ context, data }) => productShopeeCategories(context.tenantId, data));

/** The publish screen keeps the picked category for the product, for this and later publications. */
export const pickProductShopeeCategoryForListing = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(
    productStoreSchema.extend({ categoryId: shopeeCategoryIdSchema, title: listingTitleSchema }),
  )
  .handler(async ({ context, data }) => pickProductShopeeCategory(context.tenantId, data));

/**
 * "Escolher categoria" then "Publicar de novo": keeps the category for the product and the
 * answers on the publication, and sends it to Shopee again.
 */
export const pickShopeeCategoryAndRetryListing = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(
    z.object({
      listingId: z.uuid(),
      categoryId: shopeeCategoryIdSchema,
      answers: shopeeAttributeAnswersSchema,
    }),
  )
  .handler(async ({ context, data }) => {
    // Reading the questions first refuses a category Shopee does not take listings in.
    await listingShopeeQuestions(context.tenantId, data.listingId, data.categoryId);
    await saveListingShopeeCategory(database, context.tenantId, data);
    await saveListingShopeeAnswers(database, context.tenantId, data);
    logger.info("listing.shopee_category_picked", {
      tenantId: context.tenantId,
      listingId: data.listingId,
      categoryId: data.categoryId,
    });
    return retryListing(context.tenantId, data.listingId);
  });

/** "Completar e publicar": keeps the answers on the publication and sends it to Shopee again. */
export const answerShopeeAndRetryListing = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ listingId: z.uuid(), answers: shopeeAttributeAnswersSchema }))
  .handler(async ({ context, data }) => {
    await saveListingShopeeAnswers(database, context.tenantId, data);
    logger.info("listing.shopee_answered", {
      tenantId: context.tenantId,
      listingId: data.listingId,
      answers: data.answers.length,
    });
    return retryListing(context.tenantId, data.listingId);
  });

async function retryListing(tenantId: string, listingId: string) {
  const targetIds = await resetListingErrorsForRetry(database, tenantId, [listingId], {
    billing: billingRules(),
  });
  await enqueueTargets(tenantId, targetIds);
  return { retried: targetIds.length };
}
