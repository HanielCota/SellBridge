import {
  findListingShopeeQuestionSource,
  findProductShopeeQuestionSource,
  getSellableCatalogProduct,
  saveShopeeProductCategory,
  type ShopeeQuestionSource,
  type ShopeeQuestionStore,
} from "@sellbridge/database/repositories";
import {
  readShopeeAttributeQuestions,
  searchShopeeCategories,
  type ShopeeAttributeQuestion,
  type ShopeeCategoryOption,
  type StoreCredentials,
} from "@sellbridge/marketplaces";
import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import type { ShopeeAttributeAnswer } from "@sellbridge/shared/shopee-attributes";
import { database } from "@/lib/server/database";
import { shopeeApiConfig, tokenCipher } from "@/lib/server/marketplaces";

function shopeeCredentials(store: ShopeeQuestionStore): StoreCredentials {
  if (store.status !== "connected" || store.accessTokenEnc === null) {
    throw conflictError("Reconecte a loja Shopee para ver o que ela pede neste anúncio.");
  }
  return {
    externalShopId: store.externalShopId,
    accessToken: tokenCipher.decrypt(store.accessTokenEnc),
  };
}

async function askShopee(source: ShopeeQuestionSource): Promise<ShopeeAttributeQuestion[]> {
  const questions = await readShopeeAttributeQuestions(
    shopeeApiConfig,
    shopeeCredentials(source.store),
    {
      title: source.title,
      imageUrls: source.imageUrls,
      sheet: source.sheet,
      answers: source.answers,
      categoryId: source.categoryId,
    },
  );
  logger.info("listing.shopee_questions_read", { asked: questions.length });
  return questions;
}

/** What Shopee asks before taking this catalog product on the tenant's Shopee store. */
export async function productShopeeQuestions(
  tenantId: string,
  input: {
    productId: string;
    storeConnectionId: string;
    title: string;
    answers?: ShopeeAttributeAnswer[] | undefined;
  },
): Promise<ShopeeAttributeQuestion[]> {
  const source = await productSource(tenantId, input);
  return askShopee({ ...source, title: input.title, answers: input.answers ?? [] });
}

async function productSource(
  tenantId: string,
  input: { productId: string; storeConnectionId: string },
) {
  // The same visibility rule as the publish screen: a product the reseller may not sell throws.
  await getSellableCatalogProduct(database, input.productId, tenantId);
  const source = await findProductShopeeQuestionSource(database, tenantId, input);
  if (source === null) {
    throw notFoundError("Loja Shopee não encontrada. Atualize a página e escolha a loja de novo.");
  }
  return source;
}

/** The Shopee categories matching what the reseller typed, read through the chosen store. */
export async function productShopeeCategories(
  tenantId: string,
  input: { productId: string; storeConnectionId: string; text: string },
): Promise<ShopeeCategoryOption[]> {
  const source = await productSource(tenantId, input);
  return searchShopeeCategories(shopeeApiConfig, shopeeCredentials(source.store), input.text);
}

/**
 * Keeps the category the reseller picked for the product on the publish screen. Reading its
 * questions first refuses a category Shopee does not take listings in.
 */
export async function pickProductShopeeCategory(
  tenantId: string,
  input: { productId: string; storeConnectionId: string; categoryId: number; title: string },
): Promise<void> {
  const source = await productSource(tenantId, input);
  await askShopee({ ...source, title: input.title, answers: [], categoryId: input.categoryId });
  await saveShopeeProductCategory(database, tenantId, {
    supplierProductId: input.productId,
    categoryId: input.categoryId,
  });
  logger.info("listing.shopee_category_picked", { tenantId, categoryId: input.categoryId });
}

/** What Shopee still asks for a publication it refused; empty when no Shopee store refused it. */
export async function listingShopeeQuestions(
  tenantId: string,
  listingId: string,
  categoryId: number | null = null,
): Promise<ShopeeAttributeQuestion[]> {
  const source = await findListingShopeeQuestionSource(database, tenantId, listingId);
  if (source === null) {
    return [];
  }
  // A category the reseller is picking right now goes before the one she picked earlier.
  return askShopee({ ...source, categoryId: categoryId ?? source.categoryId });
}

/** The Shopee categories matching what the reseller typed, for a publication Shopee refused. */
export async function listingShopeeCategories(
  tenantId: string,
  input: { listingId: string; text: string },
): Promise<ShopeeCategoryOption[]> {
  const source = await findListingShopeeQuestionSource(database, tenantId, input.listingId);
  if (source === null) {
    return [];
  }
  return searchShopeeCategories(shopeeApiConfig, shopeeCredentials(source.store), input.text);
}
