import { z } from "zod";
import { storeSetupDiscountPrice } from "@sellbridge/shared/developer-api";
import type { StoreCredentials } from "../types.ts";
import { requestShop, type ShopeeContext } from "./client.ts";

/** Shopee takes at most 50 items per get_item_base_info and per add_discount_item. */
const ITEMS_PER_CALL = 50;

const priceInfoSchema = z.array(z.object({ original_price: z.number().positive() })).nullish();

const baseInfoSchema = z.object({
  item_list: z
    .array(
      z.object({
        item_id: z.number().int().positive(),
        has_model: z.boolean().nullish(),
        price_info: priceInfoSchema,
      }),
    )
    .nullish(),
});

const modelListSchema = z.object({
  model: z
    .array(
      z.object({
        model_id: z.number().int().nonnegative(),
        model_status: z.string().nullish(),
        price_info: priceInfoSchema,
      }),
    )
    .nullish(),
});

const discountSchema = z.object({ discount_id: z.number().int().positive() });

const addItemsSchema = z.object({
  count: z.number().int().nonnegative().nullish(),
  error_list: z
    .array(
      z.object({
        item_id: z.number().int().nonnegative(),
        model_id: z.number().int().nonnegative().nullish(),
        fail_error: z.string().nullish(),
      }),
    )
    .nullish(),
});

/** One item of a discount: its own price without variations, or one price per variation. */
export interface ShopeeDiscountItem {
  itemId: number;
  itemPromotionPrice?: number;
  models?: { modelId: number; modelPromotionPrice: number }[];
}

export interface ShopeeDiscountFailure {
  itemId: number;
  modelId: number;
  error: string;
}

function auth(store: StoreCredentials) {
  return { shopId: store.externalShopId, accessToken: store.accessToken };
}

function inBatches<Item>(items: readonly Item[]): Item[][] {
  const batches: Item[][] = [];
  for (let start = 0; start < items.length; start += ITEMS_PER_CALL) {
    batches.push(items.slice(start, start + ITEMS_PER_CALL));
  }
  return batches;
}

async function discountedModels(
  context: ShopeeContext,
  store: StoreCredentials,
  itemId: number,
  discountPercent: number,
) {
  const result = await requestShop(context, {
    ...auth(store),
    method: "GET",
    path: "/api/v2/product/get_model_list",
    payload: "response",
    schema: modelListSchema,
    query: { item_id: String(itemId) },
  });
  return (result.model ?? []).flatMap((model) => {
    const original = model.price_info?.[0]?.original_price;
    const price =
      original === undefined || model.model_status === "MODEL_UNAVAILABLE"
        ? null
        : storeSetupDiscountPrice(original, discountPercent);
    return price === null ? [] : [{ modelId: model.model_id, modelPromotionPrice: price }];
  });
}

/**
 * The discount of each published item, from the price Shopee holds now (the reseller may have
 * changed it since the setup). An item whose price the discount cannot lower is left out.
 */
export async function planShopeeDiscountItems(
  context: ShopeeContext,
  store: StoreCredentials,
  itemIds: readonly number[],
  discountPercent: number,
): Promise<ShopeeDiscountItem[]> {
  const items: ShopeeDiscountItem[] = [];
  for (const batch of inBatches(itemIds)) {
    const result = await requestShop(context, {
      ...auth(store),
      method: "GET",
      path: "/api/v2/product/get_item_base_info",
      payload: "response",
      schema: baseInfoSchema,
      query: { item_id_list: batch.join(",") },
    });
    for (const item of result.item_list ?? []) {
      if (item.has_model === true) {
        const models = await discountedModels(context, store, item.item_id, discountPercent);
        items.push(...(models.length > 0 ? [{ itemId: item.item_id, models }] : []));
        continue;
      }
      const original = item.price_info?.[0]?.original_price;
      const price =
        original === undefined ? null : storeSetupDiscountPrice(original, discountPercent);
      items.push(...(price === null ? [] : [{ itemId: item.item_id, itemPromotionPrice: price }]));
    }
  }
  return items;
}

/** Creates the shop discount. Not safe to repeat: the caller saves the id before anything else. */
export async function createShopeeDiscount(
  context: ShopeeContext,
  store: StoreCredentials,
  input: { name: string; startTime: number; endTime: number },
) {
  const result = await requestShop(context, {
    ...auth(store),
    method: "POST",
    path: "/api/v2/discount/add_discount",
    payload: "response",
    schema: discountSchema,
    json: { discount_name: input.name, start_time: input.startTime, end_time: input.endTime },
  });
  return String(result.discount_id);
}

function itemPayload(item: ShopeeDiscountItem) {
  // purchase_limit 0 is "no limit" in Shopee's terms.
  if (item.models !== undefined) {
    return {
      item_id: item.itemId,
      purchase_limit: 0,
      model_list: item.models.map((model) => ({
        model_id: model.modelId,
        model_promotion_price: model.modelPromotionPrice,
      })),
    };
  }
  return { item_id: item.itemId, purchase_limit: 0, item_promotion_price: item.itemPromotionPrice };
}

/**
 * Adds the items to the discount. Shopee answers per item, so one refused item does not stop the
 * others; an item already in this discount (a retry) comes back as `discount.item_in_promotion`.
 */
export async function addShopeeDiscountItems(
  context: ShopeeContext,
  store: StoreCredentials,
  discountId: string,
  items: readonly ShopeeDiscountItem[],
) {
  let added = 0;
  const failures: ShopeeDiscountFailure[] = [];
  for (const batch of inBatches(items)) {
    const result = await requestShop(context, {
      ...auth(store),
      method: "POST",
      path: "/api/v2/discount/add_discount_item",
      payload: "response",
      schema: addItemsSchema,
      json: { discount_id: Number(discountId), item_list: batch.map(itemPayload) },
    });
    added += result.count ?? 0;
    failures.push(
      ...(result.error_list ?? []).map((failure) => ({
        itemId: failure.item_id,
        modelId: failure.model_id ?? 0,
        error: failure.fail_error ?? "unknown",
      })),
    );
  }
  return { added, failures };
}
