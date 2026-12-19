import type { ShopeeAttributeQuestion } from "@sellbridge/marketplaces";
import { listLooseSupplierProducts } from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import type { ShopeeAttributeAnswer } from "@sellbridge/shared/shopee-attributes";
import { isValidStoreSetupLogo } from "@/features/developer-api/endpoints/store-setup-logo.server";
import { productShopeeQuestions } from "@/features/listings/shopee-questions.server";
import { isDemoMarketplaces } from "@/features/partner-webhooks/demo-marketplaces.server";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import type { AutomaticSetupSteps, FillShopeeAttributes } from "./automatic-store-setup.server";
import { planLooseSetupGroups } from "./loose-setup-groups";
import { suggestSetupAttributes } from "./setup-attribute-suggestions.server";
import { setupBatches } from "./setup-batches";

/** The answer a filled question carries; null while it is still open. */
export function answerOf(question: ShopeeAttributeQuestion): ShopeeAttributeAnswer | null {
  if (question.suggestedValueId !== null) {
    return { attributeId: question.attributeId, valueId: question.suggestedValueId, text: null };
  }
  if (question.suggestedText !== null) {
    return { attributeId: question.attributeId, valueId: null, text: question.suggestedText };
  }
  return null;
}

type PlannedProduct = Parameters<FillShopeeAttributes>[0]["products"][number];

async function reviewOf(tenantId: string, storeId: string, product: PlannedProduct) {
  const questions = await productShopeeQuestions(tenantId, {
    productId: product.productId,
    storeConnectionId: storeId,
    title: product.title,
  }).catch((error: unknown) => {
    // One product without questions still publishes; Shopee names what is missing.
    logger.warn("store_setup.automatic_questions_failed", {
      productId: product.productId,
      error,
    });
    return [];
  });
  return {
    productId: product.productId,
    title: product.title,
    questions,
    catalogDescription: product.description,
  };
}

/** The same questions and AI suggestion as the approval page, taken without a review. */
const fillFromShopee: FillShopeeAttributes = async ({ tenantId, storeId, products }) => {
  // A plan of twenty asked one by one would keep the partner waiting past its timeout.
  const reviews = [];
  for (const batch of setupBatches(products)) {
    reviews.push(
      ...(await Promise.all(batch.map(async (product) => reviewOf(tenantId, storeId, product)))),
    );
  }
  const suggested = await suggestSetupAttributes(reviews);
  return new Map(
    suggested.map(({ productId, questions }) => [
      productId,
      questions.map(answerOf).filter((answer) => answer !== null),
    ]),
  );
};

/** The local demo asks neither Shopee nor an AI provider. */
const fillForDemo: FillShopeeAttributes = async () => new Map();

export function automaticSetupSteps(): AutomaticSetupSteps {
  return {
    fillAttributes: isDemoMarketplaces() ? fillForDemo : fillFromShopee,
    isValidLogo: isValidStoreSetupLogo,
    groupLooseProducts: async (supplierId, plannedIds) =>
      planLooseSetupGroups(
        plannedIds,
        await listLooseSupplierProducts(database, supplierId),
        environment.STOCK_SAFETY_UNITS,
      ),
  };
}
