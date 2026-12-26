import { createHash } from "node:crypto";
import { assertCents } from "@sellbridge/shared/money";
import { z } from "zod";
import {
  hasMarketplaceCause,
  isMarketplaceAuthError,
  isMarketplaceError,
  marketplaceError,
} from "../errors.ts";
import type {
  DescriptionUpdate,
  PublishedListing,
  PublishOptions,
  PublishProductInput,
  StockPriceUpdate,
  StoreCredentials,
} from "../types.ts";
import {
  packageDimensions,
  readListingAttributes,
  readListingBrand,
  readListingChannels,
  chosenCategory,
  recommendCategory,
} from "./catalog.ts";
import { requestShop, type ShopeeContext } from "./client.ts";
import { SHOPEE_SHOP_CANNOT_LIST_MESSAGE } from "./error-messages.ts";
import { needsVariation, recordUnconfirmedChange } from "./failure-list.ts";
import { uploadImages } from "./images.ts";
import { liveUpdateFailure, type ShopeeItemLookup } from "./item-gone.ts";
import {
  checkListingLimits,
  listingGtin,
  parentGtin,
  readItemLimits,
  type VariationBarcode,
} from "./listing-limits.ts";
import { shopeeTaxInfo } from "./tax-info.ts";

const numericId = z.number().int().positive();
const createdSchema = z.object({ item_id: numericId });
const searchSchema = z.object({
  item_id_list: z.array(numericId),
  total_count: z.number().int().nonnegative(),
});
const updateSchema = z.object({
  // Shopee leaves model_id out of success_list rows for items without variations.
  success_list: z
    .array(z.object({ model_id: z.number().int().nonnegative().optional() }))
    .nullish(),
  failure_list: z.array(z.object({ failed_reason: z.string() })).nullish(),
});
const MAX_STOCK = 2_147_483_647;
const SETTLE_MS = 5 * 60 * 1_000;
const AMBIGUOUS_CREATION_ERRORS = [
  "error_inner",
  "error_server",
  "error_network",
  "error_system_busy",
];

export function priceInReais(cents: number): number {
  if (assertCents(cents) <= 0) {
    throw marketplaceError("O preço do anúncio precisa ser maior que zero.", { retryable: false });
  }

  return cents / 100;
}

export function stockQuantity(stock: number): number {
  if (!Number.isSafeInteger(stock) || stock < 0 || stock > MAX_STOCK) {
    throw marketplaceError("Informe uma quantidade de estoque válida para a Shopee.", {
      retryable: false,
    });
  }

  return stock;
}

function listingIds(externalId: string): { itemId: number; modelId: number } {
  const [item, model = "0"] = externalId.split(":");
  const itemId = Number(item);
  const modelId = Number(model);

  if (
    !/^\d+(?::[1-9]\d*)?$/.test(externalId) ||
    !Number.isSafeInteger(itemId) ||
    itemId <= 0 ||
    !Number.isSafeInteger(modelId)
  ) {
    throw marketplaceError("O código do anúncio da Shopee é inválido.", { retryable: false });
  }

  return { itemId, modelId };
}

function packageWeight(grams: number | null | undefined): number {
  if (grams === undefined || grams === null || !Number.isSafeInteger(grams) || grams <= 0) {
    throw marketplaceError("Falta o peso da embalagem no cadastro do fornecedor.", {
      retryable: false,
      fixedBy: "supplier",
    });
  }

  return grams / 1_000;
}

function published(store: StoreCredentials, itemId: number): PublishedListing {
  return {
    externalId: String(itemId),
    externalUrl: `https://shopee.com.br/product/${encodeURIComponent(store.externalShopId)}/${itemId}`,
  };
}

/** Shopee has no creation idempotency key. A stable item SKU lets a retry find its own item. */
function publicationSku(idempotencyKey: string): string {
  return "SB-" + createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 24);
}

/** Every status an item the earlier attempt created can be in, short of deleted. */
const RECOVERABLE_STATUSES = ["NORMAL", "UNLIST", "REVIEWING", "BANNED"] as const;
const SEARCH_STATUS_REFUSALS = ["product.error_param_item_status", "error_param_item_status"];

/**
 * A refused search says nothing about whether the earlier item exists, so creating again could
 * duplicate it: the retry waits instead of ending the publication with Shopee's raw code.
 */
function searchRefusedError(error: unknown): unknown {
  if (SEARCH_STATUS_REFUSALS.some((cause) => hasMarketplaceCause(error, cause))) {
    return marketplaceError(
      "A Shopee não deixou conferir o anúncio da tentativa anterior. O SellBridge tenta de novo sozinho em instantes.",
      { retryable: true, cause: error },
    );
  }
  return error;
}

async function findExisting(context: ShopeeContext, store: StoreCredentials, sku: string) {
  const result = await requestShop(context, {
    accessToken: store.accessToken,
    shopId: store.externalShopId,
    method: "GET",
    path: "/api/v2/product/search_item",
    payload: "response",
    schema: searchSchema,
    query: { page_size: "2", item_sku: sku, item_status: RECOVERABLE_STATUSES },
  }).catch((error: unknown) => {
    throw searchRefusedError(error);
  });
  if (result.total_count > 1 || result.item_id_list.length > 1) {
    throw marketplaceError(
      "A Shopee encontrou mais de um anúncio com o código desta publicação. Confira os anúncios na Central do Vendedor.",
      { retryable: false },
    );
  }

  if (result.total_count > result.item_id_list.length) {
    throw marketplaceError("A Shopee ainda não retornou o anúncio da publicação anterior.", {
      retryable: true,
    });
  }

  return result.item_id_list[0];
}

/** The item a publication created, found by the SKU made from its key; undefined when none was. */
export async function findPublishedItem(
  context: ShopeeContext,
  store: StoreCredentials,
  idempotencyKey: string,
): Promise<number | undefined> {
  return findExisting(context, store, publicationSku(idempotencyKey));
}

/**
 * The item does not exist yet when add_item answers "Item status error", so the refusal is about
 * the shop, not an item (see SHOPEE_SHOP_CANNOT_LIST_MESSAGE).
 */
const CREATION_STATUS_REFUSALS = ["error_param_item_status"];

/** The refusal in the reseller's words; Shopee's own answer stays as the cause for support. */
function creationFailure(error: unknown): unknown {
  if (
    !isMarketplaceError(error) ||
    !CREATION_STATUS_REFUSALS.some((cause) => hasMarketplaceCause(error, cause))
  ) {
    return error;
  }

  const status = error.details.status;
  const causes: unknown = Reflect.get(error.details, "causes");
  return marketplaceError(SHOPEE_SHOP_CANNOT_LIST_MESSAGE, {
    retryable: false,
    status: typeof status === "number" ? status : null,
    causes: Array.isArray(causes) ? causes.filter((cause) => typeof cause === "string") : [],
    cause: error,
  });
}

export function creationRefused(error: unknown): boolean {
  if (isMarketplaceAuthError(error)) {
    return true;
  }

  if (
    !isMarketplaceError(error) ||
    AMBIGUOUS_CREATION_ERRORS.some((code) => hasMarketplaceCause(error, code))
  ) {
    return false;
  }

  const status = error.details.status;
  return (
    typeof status === "number" &&
    status >= 200 &&
    status < 500 &&
    status !== 408 &&
    (status >= 400 || Array.isArray(Reflect.get(error.details, "causes")))
  );
}

function descriptionText(description: string): string {
  const text = description.trim();
  if (text === "") {
    throw marketplaceError("A Shopee exige uma descrição do produto.", { retryable: false });
  }

  return text;
}

/** What the hidden parent of a listing with variations is checked against before add_item. */
export interface ShopeeParentVariations {
  readonly barcodes: readonly VariationBarcode[];
  readonly options: readonly string[];
}

async function listingBody(
  context: ShopeeContext,
  store: StoreCredentials,
  input: PublishProductInput,
  listing: { readonly sku: string; readonly variations: ShopeeParentVariations | undefined },
) {
  const { sku, variations } = listing;
  const taxInfo = shopeeTaxInfo(input.productFiscal);
  const originalPrice = priceInReais(input.priceCents);
  const stock = stockQuantity(input.stock);
  const weight = packageWeight(input.packageWeightGrams);
  const description = descriptionText(input.description);
  const dimensions = packageDimensions(input);
  const logisticInfo = await readListingChannels(context, store, weight, dimensions);
  const images = await uploadImages(context, input.imageUrls);
  // A category the reseller picked wins: she only picks where Shopee suggested none.
  const category =
    input.shopeeCategoryId === undefined || input.shopeeCategoryId === null
      ? await recommendCategory(context, store, input.title, images[0] ?? "")
      : await chosenCategory(context, store, input.shopeeCategoryId);
  const [attributes, brand, limits] = await Promise.all([
    readListingAttributes(context, store, category, input),
    readListingBrand(context, store, category.categoryId, input.mercadoLivreAttributes?.BRAND),
    readItemLimits(context, store, category.categoryId),
  ]);
  const title = input.title.trim();
  checkListingLimits(limits, {
    title,
    description,
    imageCount: images.length,
    variationOptions: variations?.options ?? [],
  });
  const gtin =
    variations === undefined
      ? listingGtin(limits.gtinRule, input.mercadoLivreAttributes?.GTIN)
      : parentGtin(limits.gtinRule, variations.barcodes);
  return {
    original_price: originalPrice,
    description,
    weight,
    item_name: title,
    item_status: "NORMAL",
    item_sku: sku,
    condition: "NEW",
    dimension: dimensions,
    category_id: category.categoryId,
    image: { image_id_list: images },
    logistic_info: logisticInfo,
    attribute_list: attributes,
    brand,
    tax_info: taxInfo,
    gtin_code: gtin,
    seller_stock: [{ stock }],
  };
}

export async function publishProduct(
  context: ShopeeContext,
  store: StoreCredentials,
  input: PublishProductInput,
  options?: PublishOptions & { itemStatus?: "UNLIST"; variations?: ShopeeParentVariations },
): Promise<PublishedListing> {
  const sku = publicationSku(input.idempotencyKey);
  if (options?.creationStartedAt != null) {
    const existing = await findExisting(context, store, sku);
    if (existing !== undefined) {
      return { ...published(store, existing), recovered: true };
    }

    if (context.now().getTime() - options.creationStartedAt.getTime() < SETTLE_MS) {
      throw marketplaceError("A Shopee ainda está confirmando o anúncio da tentativa anterior.", {
        retryable: true,
      });
    }

    await options.creationAbsent();
  }

  const body = await listingBody(context, store, input, {
    sku,
    variations: options?.variations,
  });
  await options?.beforeCreate();
  try {
    const created = await requestShop(context, {
      accessToken: store.accessToken,
      shopId: store.externalShopId,
      method: "POST",
      path: "/api/v2/product/add_item",
      payload: "response",
      schema: createdSchema,
      json: { ...body, item_status: options?.itemStatus ?? "NORMAL" },
    });
    return published(store, created.item_id);
  } catch (error) {
    if (creationRefused(error)) {
      await options?.creationRejected();
    }

    throw creationFailure(error);
  }
}

interface CheckedUpdate {
  readonly path: string;
  readonly itemId: number;
  readonly modelId: number;
  /** What was updated, in the reseller's words. */
  readonly field: string;
}

function checkUpdate(result: z.output<typeof updateSchema>, update: CheckedUpdate): void {
  const isConfirmed =
    (result.failure_list?.length ?? 0) === 0 &&
    result.success_list?.some((row) => (row.model_id ?? 0) === update.modelId) === true;
  if (isConfirmed) {
    return;
  }
  const causes = recordUnconfirmedChange(
    { path: update.path, itemId: update.itemId },
    result.failure_list,
  );
  if (update.modelId === 0 && needsVariation(result.failure_list)) {
    throw marketplaceError(
      `A Shopee não aceita mais a atualização de ${update.field} deste anúncio. Para voltar a atualizar, remova esta publicação e publique o produto de novo.`,
      { retryable: false, ...(causes.length === 0 ? {} : { causes }) },
    );
  }
  throw marketplaceError(
    `A Shopee não confirmou a atualização de ${update.field}. Confira o anúncio na Central do Vendedor.`,
    { retryable: false, ...(causes.length === 0 ? {} : { causes }) },
  );
}

async function updateLiveListing(lookup: ShopeeItemLookup, action: () => Promise<void>) {
  try {
    await action();
  } catch (error) {
    throw await liveUpdateFailure(lookup, error);
  }
}

export async function updateStockPrice(
  context: ShopeeContext,
  store: StoreCredentials,
  update: StockPriceUpdate,
) {
  const { itemId, modelId } = listingIds(update.externalId);
  const stock = update.stock === undefined ? undefined : stockQuantity(update.stock);
  const price = update.priceCents === undefined ? undefined : priceInReais(update.priceCents);
  await updateLiveListing({ context, store, itemId }, async () => {
    if (stock !== undefined) {
      const path = "/api/v2/product/update_stock";
      const result = await requestShop(context, {
        accessToken: store.accessToken,
        shopId: store.externalShopId,
        method: "POST",
        path,
        setsFinalValue: true,
        payload: "response",
        schema: updateSchema,
        json: { item_id: itemId, stock_list: [{ model_id: modelId, seller_stock: [{ stock }] }] },
      });
      checkUpdate(result, { path, itemId, modelId, field: "estoque" });
    }

    if (price !== undefined) {
      const path = "/api/v2/product/update_price";
      const result = await requestShop(context, {
        accessToken: store.accessToken,
        shopId: store.externalShopId,
        method: "POST",
        path,
        setsFinalValue: true,
        payload: "response",
        schema: updateSchema,
        json: { item_id: itemId, price_list: [{ model_id: modelId, original_price: price }] },
      });
      checkUpdate(result, { path, itemId, modelId, field: "preço" });
    }
  });
}

export async function updateDescription(
  context: ShopeeContext,
  store: StoreCredentials,
  update: DescriptionUpdate,
) {
  const { itemId } = listingIds(update.externalId);
  await updateLiveListing({ context, store, itemId }, async () => {
    await requestShop(context, {
      accessToken: store.accessToken,
      shopId: store.externalShopId,
      method: "POST",
      path: "/api/v2/product/update_item",
      setsFinalValue: true,
      payload: "response",
      schema: createdSchema,
      json: {
        item_id: itemId,
        description: descriptionText(update.plainText),
      },
    });
  });
}
