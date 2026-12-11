import { notFoundError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import {
  mergeShopeeAttributeAnswers,
  readShopeeAttributeAnswers,
  type ShopeeAttributeAnswer,
} from "@sellbridge/shared/shopee-attributes";
import { and, asc, eq } from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  listings,
  listingTargets,
  shopeeProductCategories,
  storeConnections,
  supplierProducts,
} from "../schema/index.ts";
import { findShopeeProductCategory } from "./shopee-product-categories.ts";

/** The Shopee store a question is asked through, with the sealed token the caller opens. */
export interface ShopeeQuestionStore {
  readonly status: (typeof storeConnections.$inferSelect)["status"];
  readonly externalShopId: string;
  readonly accessTokenEnc: string | null;
  readonly expiresAt: Date | null;
}

/** What Shopee needs to pick the category and match the sheet, for one listing or product. */
export interface ShopeeQuestionSource {
  readonly title: string;
  readonly imageUrls: readonly string[];
  readonly sheet: Readonly<Record<string, string>>;
  readonly answers: readonly ShopeeAttributeAnswer[];
  /** The Shopee category the reseller picked for the product; null when Shopee suggests it. */
  readonly categoryId: number | null;
  readonly store: ShopeeQuestionStore;
}

const storeColumns = {
  status: storeConnections.status,
  externalShopId: storeConnections.externalShopId,
  accessTokenEnc: storeConnections.accessTokenEnc,
  expiresAt: storeConnections.expiresAt,
};

/** Stored answers that no longer parse are dropped with a log: the reseller answers again. */
function storedAnswers(listingId: string, stored: unknown): ShopeeAttributeAnswer[] {
  const answers = readShopeeAttributeAnswers(stored);
  if (answers === null) {
    logger.warn("listing.shopee_answers_unreadable", { listingId });
    return [];
  }
  return answers;
}

/**
 * The tenant's listing as Shopee sees it, through the first of its Shopee stores that did not
 * publish it; null when every Shopee store has it or it goes to no Shopee store.
 */
export async function findListingShopeeQuestionSource(
  database: Database,
  tenantId: string,
  listingId: string,
): Promise<ShopeeQuestionSource | null> {
  const [row] = await database
    .select({
      title: listings.title,
      listingImageUrls: listings.imageUrls,
      answers: listings.shopeeAttributeAnswers,
      productImageUrls: supplierProducts.imageUrls,
      sheet: supplierProducts.mercadoLivreAttributes,
      categoryId: shopeeProductCategories.categoryId,
      store: storeColumns,
    })
    .from(listings)
    .innerJoin(supplierProducts, eq(supplierProducts.id, listings.supplierProductId))
    .leftJoin(
      shopeeProductCategories,
      and(
        eq(shopeeProductCategories.tenantId, listings.tenantId),
        eq(shopeeProductCategories.supplierProductId, listings.supplierProductId),
      ),
    )
    .innerJoin(listingTargets, eq(listingTargets.listingId, listings.id))
    .innerJoin(storeConnections, eq(storeConnections.id, listingTargets.storeConnectionId))
    .where(
      and(
        eq(listings.tenantId, tenantId),
        eq(listings.id, listingId),
        eq(storeConnections.marketplace, "shopee"),
        eq(listingTargets.status, "error"),
      ),
    )
    .orderBy(asc(listingTargets.id))
    .limit(1);
  if (row === undefined) {
    return null;
  }
  return {
    title: row.title,
    imageUrls: row.listingImageUrls ?? row.productImageUrls,
    sheet: row.sheet,
    answers: storedAnswers(listingId, row.answers),
    categoryId: row.categoryId,
    store: row.store,
  };
}

/** A catalog product as Shopee would see it on one of the tenant's Shopee stores. */
export async function findProductShopeeQuestionSource(
  database: Database,
  tenantId: string,
  input: { productId: string; storeConnectionId: string },
): Promise<Omit<ShopeeQuestionSource, "title" | "answers"> | null> {
  const [store] = await database
    .select(storeColumns)
    .from(storeConnections)
    .where(
      and(
        eq(storeConnections.tenantId, tenantId),
        eq(storeConnections.id, input.storeConnectionId),
        eq(storeConnections.marketplace, "shopee"),
      ),
    )
    .limit(1);
  const [product] = await database
    .select({
      imageUrls: supplierProducts.imageUrls,
      sheet: supplierProducts.mercadoLivreAttributes,
    })
    .from(supplierProducts)
    .where(eq(supplierProducts.id, input.productId))
    .limit(1);
  if (store === undefined || product === undefined) {
    return null;
  }
  const categoryId = await findShopeeProductCategory(database, tenantId, input.productId);
  return { imageUrls: product.imageUrls, sheet: product.sheet, categoryId, store };
}

/** Keeps the reseller's answers on the listing, replacing earlier answers to the same attribute. */
export async function saveListingShopeeAnswers(
  database: Database,
  tenantId: string,
  input: { listingId: string; answers: readonly ShopeeAttributeAnswer[] },
): Promise<void> {
  await database.transaction(async (transaction) => {
    const [row] = await transaction
      .select({ answers: listings.shopeeAttributeAnswers })
      .from(listings)
      .where(and(eq(listings.tenantId, tenantId), eq(listings.id, input.listingId)))
      .for("update");
    if (row === undefined) {
      throw notFoundError("Publicação não encontrada. Atualize a lista de publicações.");
    }
    const merged = mergeShopeeAttributeAnswers(
      storedAnswers(input.listingId, row.answers),
      input.answers,
    );
    await transaction
      .update(listings)
      .set({ shopeeAttributeAnswers: merged })
      .where(and(eq(listings.tenantId, tenantId), eq(listings.id, input.listingId)));
  });
}
