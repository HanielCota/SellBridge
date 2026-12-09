import {
  findListingShopeeQuestionSource,
  findProductShopeeQuestionSource,
  getSellableCatalogProduct,
  type ShopeeQuestionSource,
  type ShopeeQuestionStore,
} from "@sellbridge/database/repositories";
import {
  readShopeeAttributeQuestions,
  type ShopeeAttributeQuestion,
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
  // The same visibility rule as the publish screen: a product the reseller may not sell throws.
  await getSellableCatalogProduct(database, input.productId, tenantId);
  const source = await findProductShopeeQuestionSource(database, tenantId, input);
  if (source === null) {
    throw notFoundError("Loja Shopee não encontrada. Atualize a página e escolha a loja de novo.");
  }
  return askShopee({ ...source, title: input.title, answers: input.answers ?? [] });
}

/** What Shopee still asks for a publication it refused; empty when no Shopee store refused it. */
export async function listingShopeeQuestions(
  tenantId: string,
  listingId: string,
): Promise<ShopeeAttributeQuestion[]> {
  const source = await findListingShopeeQuestionSource(database, tenantId, listingId);
  if (source === null) {
    return [];
  }
  return askShopee(source);
}
