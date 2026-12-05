import {
  resetListingErrorsForRetry,
  saveListingShopeeAnswers,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import { listingTitleSchema } from "@sellbridge/shared/schemas";
import { shopeeAttributeAnswersSchema } from "@sellbridge/shared/shopee-attributes";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "@/lib/server/database";
import { tenantMiddleware } from "@/lib/server/middleware";
import { billingRules } from "@/features/billing/billing-config.server";
import { enqueueTargets } from "./publish-listing.server";
import { listingShopeeQuestions, productShopeeQuestions } from "./shopee-questions.server";

/** The publish screen: what Shopee asks for this product on the chosen Shopee store. */
export const getProductShopeeQuestions = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(
    z.object({ productId: z.uuid(), storeConnectionId: z.uuid(), title: listingTitleSchema }),
  )
  .handler(async ({ context, data }) => productShopeeQuestions(context.tenantId, data));

/** The refused publication's card: what Shopee still asks before taking it. */
export const getListingShopeeQuestions = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(z.object({ listingId: z.uuid() }))
  .handler(async ({ context, data }) => listingShopeeQuestions(context.tenantId, data.listingId));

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
    const targetIds = await resetListingErrorsForRetry(
      database,
      context.tenantId,
      [data.listingId],
      {
        billing: billingRules(),
      },
    );
    await enqueueTargets(context.tenantId, targetIds);
    return { retried: targetIds.length };
  });
