import { z } from "zod";
import { logger } from "@sellbridge/shared/logger";
import {
  hasMarketplaceCause,
  isMarketplaceError,
  marketplaceError,
  marketplaceIssues,
} from "../errors.ts";
import type {
  PublishedShopeeModel,
  PublishProductInput,
  ShopeeListingModel,
  ShopeeModelPublishOptions,
  StoreCredentials,
} from "../types.ts";
import { requestShop, type ShopeeContext } from "./client.ts";
import { SHOPEE_ITEM_BLOCKED_MESSAGE } from "./error-messages.ts";
import { failedReasons, recordUnconfirmedChange } from "./failure-list.ts";
import { uploadOptionImages } from "./images.ts";
import { shopeeGtin, type VariationBarcode } from "./listing-limits.ts";
import { creationRefused, priceInReais, publishProduct, stockQuantity } from "./listings.ts";

const tierSchema = z.object({
  name: z.string(),
  option_list: z.array(z.object({ option: z.string() })),
});
const standardTierSchema = z.object({
  variation_name: z.string(),
  variation_option_list: z.array(z.object({ variation_option_name: z.string() })),
});
const modelListSchema = z.object({
  tier_variation: z.array(tierSchema).nullish(),
  standardise_tier_variation: z.array(standardTierSchema).nullish(),
  model: z
    .array(
      z.object({
        model_id: z.number().int().nonnegative(),
        model_sku: z.string().nullish(),
        tier_index: z.array(z.number().int().nonnegative()).nullish(),
      }),
    )
    .nullish(),
});
const itemStatusSchema = z.object({
  item_list: z.array(z.object({ item_id: z.number().int().positive(), item_status: z.string() })),
});
const availabilitySchema = z.object({
  success_list: z
    .array(z.object({ item_id: z.number().int().positive(), unlist: z.boolean() }))
    .nullish(),
  failure_list: z.array(z.unknown()).nullish(),
});

function variationGrid(models: readonly ShopeeListingModel[]) {
  const dimensions = [
    { name: "Cor", field: "color" },
    { name: "Tamanho", field: "size" },
  ] as const;
  const tiers = dimensions.flatMap(({ name, field }) => {
    const options = new Set(models.map((model) => model[field]));

    if (options.size === 1 && options.has(null)) {
      return [];
    }

    if (options.has(null)) {
      throw marketplaceError(
        "Faltam a cor ou o tamanho de uma variação no cadastro do fornecedor.",
        { retryable: false, fixedBy: "supplier" },
      );
    }

    return [
      {
        name,
        field,
        option_list: [...options]
          .filter((option) => option !== null)
          .toSorted()
          .map((option) => ({ option })),
      },
    ];
  });
  const combinations = models.map((model) => ({
    targetId: model.targetId,
    model_sku: `SB-${model.targetId.replaceAll("-", "")}`,
    tier_index: tiers.map(({ field, option_list }) =>
      option_list.findIndex(({ option }) => option === model[field]),
    ),
    original_price: priceInReais(model.priceCents),
    gtin_code: shopeeGtin(model.gtin),
    seller_stock: [{ stock: stockQuantity(model.stock) }],
  }));
  const keys = new Set(combinations.map(({ tier_index }) => tier_index.join(",")));

  if (tiers.length === 0 || combinations.length > 50 || keys.size !== combinations.length) {
    throw marketplaceError(
      "A grade do cadastro do fornecedor tem cores e tamanhos repetidos ou passa de 50 combinações.",
      { retryable: false, fixedBy: "supplier" },
    );
  }

  return {
    tiers: tiers.map(({ name, option_list }) => ({ name, option_list })),
    colorImages: colorImages(models, tiers[0]?.field === "color" ? tiers[0].option_list : []),
    combinations,
  };
}

function variationBarcode(model: ShopeeListingModel): VariationBarcode {
  const label = [model.color, model.size].filter((part) => part !== null).join(" / ");
  return { label, gtin: model.gtin };
}

/**
 * The photo of each colour option, in option order, or none at all: Shopee refuses a variation
 * where only some options carry a photo (error_tier_img_partial).
 */
function colorImages(
  models: readonly ShopeeListingModel[],
  colors: readonly { option: string }[],
): string[] {
  const images = colors.map(
    ({ option }) =>
      models.find((model) => model.color === option && model.colorImageUrl != null)
        ?.colorImageUrl ?? null,
  );
  return images.every((image) => image !== null) ? images : [];
}

/** The variations as get_model_list returns them, in either of Shopee's two formats. */
function currentTiers(actual: z.output<typeof modelListSchema>) {
  const legacy = actual.tier_variation ?? [];
  if (legacy.length > 0) {
    return legacy;
  }
  return (actual.standardise_tier_variation ?? []).map((tier) => ({
    name: tier.variation_name,
    option_list: tier.variation_option_list.map((option) => ({
      option: option.variation_option_name,
    })),
  }));
}

/**
 * The variations in the standardised format Shopee asks for since 12/09/2025 (the plain
 * tier_variation is deprecated). Variation and option id 0 mark the seller's own names.
 */
function standardisedTiers(
  tiers: ReturnType<typeof variationGrid>["tiers"],
  colorImageIds: readonly string[],
) {
  return tiers.map(({ name, option_list }, tierIndex) => ({
    variation_id: 0,
    variation_group_id: 0,
    variation_name: name,
    variation_option_list: option_list.map(({ option }, optionIndex) => {
      const imageId = tierIndex === 0 ? colorImageIds[optionIndex] : undefined;
      return {
        variation_option_id: 0,
        variation_option_name: option,
        ...(imageId === undefined ? {} : { image_id: imageId }),
      };
    }),
  }));
}

async function readModels(context: ShopeeContext, store: StoreCredentials, itemId: string) {
  return requestShop(context, {
    accessToken: store.accessToken,
    shopId: store.externalShopId,
    method: "GET",
    path: "/api/v2/product/get_model_list",
    payload: "response",
    schema: modelListSchema,
    query: { item_id: itemId },
  });
}

/**
 * Shopee answers add_item before the new item takes edits: right after it, init_tier_variation
 * and unlist_item were refused with this error in production (2026-12-03), and get_model_list
 * still showed no variations seconds after init_tier_variation.
 */
const ITEM_STATUS_REFUSALS = ["product.error_param_item_status", "error_param_item_status"];
/** Pauses between checks while Shopee finishes a step: about 30 seconds in all. */
const SETTLE_WAITS_IN_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const;
/** Statuses that take variations and activation. */
const EDITABLE_STATUSES: ReadonlySet<string> = new Set(["NORMAL", "UNLIST"]);
/** Statuses no wait can change: Shopee banned or deleted the item. */
const BLOCKED_STATUSES: ReadonlySet<string> = new Set(["BANNED", "SELLER_DELETE", "SHOPEE_DELETE"]);
/**
 * The init_tier_variation docs ask to wait at least 5 seconds after creating an item before
 * creating its variations, as Shopee may still be processing it.
 */
const VARIATIONS_AFTER_CREATION_WAIT_IN_MS = 5_000;
/**
 * Five seconds were not always enough: in production (2026-12-05) Shopee still refused the
 * variations with "The item is still being created. Please wait 5 seconds before creating
 * variation." (product.error_busi). The refused request took no effect, so it is sent again.
 */
const STILL_BEING_CREATED_PATTERN = /still being created/i;
const STILL_BEING_CREATED_WAITS_IN_MS = [5_000, 10_000] as const;
/** Shopee refused the activation of every item sent, saying nothing about why. */
const ACTIVATION_REFUSALS = [
  "product.error_unlist_item_all_failed",
  "error_unlist_item_all_failed",
];

function itemNotReadyError() {
  return marketplaceError(
    "A Shopee ainda está preparando este anúncio. O SellBridge tenta de novo sozinho em instantes.",
    { retryable: true },
  );
}

/**
 * Once the retries run out the refusal is final, so the text no longer promises one. Shopee gives
 * no reason; listing credits are the likely cause (not proven: shops refusing add_item with
 * "Item status error" showed none left in the Seller Centre, 2026-12-07).
 */
const ACTIVATION_REFUSED_MESSAGE =
  "A Shopee não deixou ativar este anúncio. Isso costuma ser falta de Créditos de Anúncios na sua loja. Recarregue na Central do Vendedor da Shopee e clique em Tentar de novo.";

/** The final text, with Shopee's own reason when its answer carried one. */
function activationRefusedMessage(reasons: readonly string[]): string {
  const said = [...new Set(reasons.map((reason) => reason.trim()))].filter(
    (reason) => reason !== "",
  );
  if (said.length === 0) {
    return ACTIVATION_REFUSED_MESSAGE;
  }
  return `A Shopee não deixou ativar este anúncio e disse: "${said.join("; ")}". Resolva isso na Central do Vendedor da Shopee e clique em Tentar de novo.`;
}

function activationPendingError(cause: unknown) {
  return marketplaceError(
    "A Shopee ainda não ativou o anúncio com variações. O SellBridge tenta de novo sozinho em instantes.",
    {
      retryable: true,
      cause,
      exhaustedMessage: activationRefusedMessage(marketplaceIssues(cause)),
    },
  );
}

function isItemStatusRefusal(error: unknown): boolean {
  return ITEM_STATUS_REFUSALS.some((cause) => hasMarketplaceCause(error, cause));
}

function isStillBeingCreated(error: unknown): boolean {
  return isMarketplaceError(error) && STILL_BEING_CREATED_PATTERN.test(error.message);
}

/** False when Shopee answered that the new item is still being created; any other error throws. */
async function sentUnlessStillBeingCreated(send: () => Promise<void>): Promise<boolean> {
  try {
    await send();
    return true;
  } catch (error) {
    if (isStillBeingCreated(error)) {
      return false;
    }
    throw error;
  }
}

/** Sends again, after a growing pause, while Shopee says the new item is still being created. */
async function sendWhenItemCreated(context: ShopeeContext, send: () => Promise<void>) {
  for (const waitInMs of STILL_BEING_CREATED_WAITS_IN_MS) {
    const sent = await sentUnlessStillBeingCreated(send);
    if (sent) {
      return;
    }
    logger.warn("shopee.item_still_being_created", { waitInMs });
    await context.sleep(waitInMs);
  }
  await send();
}

/** Asks `check` again after each pause until it answers; null once the pauses run out. */
async function settled<Result>(
  context: ShopeeContext,
  check: () => Promise<Result | null>,
): Promise<Result | null> {
  const first = await check();
  if (first !== null) {
    return first;
  }

  for (const waitInMs of SETTLE_WAITS_IN_MS) {
    await context.sleep(waitInMs);
    const result = await check();
    if (result !== null) {
      return result;
    }
  }

  return null;
}

async function readItemStatus(
  context: ShopeeContext,
  store: StoreCredentials,
  itemId: number,
): Promise<string | null> {
  const result = await requestShop(context, {
    accessToken: store.accessToken,
    shopId: store.externalShopId,
    method: "GET",
    path: "/api/v2/product/get_item_base_info",
    payload: "response",
    schema: itemStatusSchema,
    query: { item_id_list: String(itemId) },
  });
  return result.item_list.find((item) => item.item_id === itemId)?.item_status ?? null;
}

/** Waits until Shopee lets the item be edited, and returns its status. */
async function editableItemStatus(
  context: ShopeeContext,
  store: StoreCredentials,
  itemId: number,
): Promise<string> {
  const status = await settled(context, async () => {
    const current = await readItemStatus(context, store, itemId);

    if (current !== null && BLOCKED_STATUSES.has(current)) {
      throw marketplaceError(SHOPEE_ITEM_BLOCKED_MESSAGE, { retryable: false });
    }

    return current !== null && EDITABLE_STATUSES.has(current) ? current : null;
  });

  if (status === null) {
    logger.warn("shopee.item_not_ready", { itemId });
    throw itemNotReadyError();
  }

  return status;
}

function comparableOption(option: string): string {
  return option.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
}

function sameOption(shown: string, sent: string): boolean {
  return comparableOption(shown) === comparableOption(sent);
}

/** The variations once Shopee shows them all, or null while some are missing. */
function matchedModels(
  actual: z.output<typeof modelListSchema>,
  expected: ReturnType<typeof variationGrid>,
  parent: { externalId: string; externalUrl: string | null },
): PublishedShopeeModel[] | null {
  const tiers = currentTiers(actual);
  const rows = actual.model ?? [];
  const bySku = new Map(rows.map((row) => [row.model_sku, row]));
  const ids = new Set(rows.map(({ model_id }) => model_id));
  const confirmed = expected.combinations.flatMap(({ targetId, model_sku, tier_index }) => {
    const row = bySku.get(model_sku);

    if (!row || row.model_id === 0 || row.tier_index?.length !== tiers.length) {
      return [];
    }

    // Tiers come back in the order sent, but Shopee may rename a standardised tier ("Cor" →
    // "Color") or change an option's case and spacing: comparing names exactly never confirmed.
    const matches = expected.tiers.every(({ option_list }, index) => {
      const shown = tiers[index]?.option_list[row.tier_index?.[index] ?? -1]?.option;
      const sent = option_list[tier_index[index] ?? -1]?.option;
      return shown !== undefined && sent !== undefined && sameOption(shown, sent);
    });

    return matches
      ? [
          {
            targetId,
            externalId: `${parent.externalId}:${row.model_id}`,
            externalUrl: parent.externalUrl,
          },
        ]
      : [];
  });

  if (
    tiers.length !== expected.tiers.length ||
    rows.length !== expected.combinations.length ||
    ids.size !== rows.length ||
    confirmed.length !== rows.length
  ) {
    return null;
  }

  return confirmed;
}

async function confirmedModels(
  context: ShopeeContext,
  store: StoreCredentials,
  grid: ReturnType<typeof variationGrid>,
  parent: { externalId: string; externalUrl: string | null },
): Promise<PublishedShopeeModel[]> {
  const confirmed = await settled(context, async () =>
    matchedModels(await readModels(context, store, parent.externalId), grid, parent),
  );

  if (confirmed === null) {
    throw marketplaceError(
      "A Shopee ainda não confirmou todas as cores e tamanhos deste anúncio.",
      {
        retryable: true,
      },
    );
  }

  return confirmed;
}

/** Whether Shopee shows any variation on the item, waiting for those an earlier attempt sent. */
async function hasVariations(
  context: ShopeeContext,
  store: StoreCredentials,
  itemId: string,
  sentBefore: boolean,
): Promise<boolean> {
  const check = async () =>
    currentTiers(await readModels(context, store, itemId)).length > 0 ? true : null;

  if (!sentBefore) {
    return (await check()) ?? false;
  }

  return (await settled(context, check)) ?? false;
}

async function showItem(context: ShopeeContext, store: StoreCredentials, itemId: number) {
  const status = await editableItemStatus(context, store, itemId);

  if (status === "NORMAL") {
    return;
  }

  const result = await requestShop(context, {
    accessToken: store.accessToken,
    shopId: store.externalShopId,
    method: "POST",
    path: "/api/v2/product/unlist_item",
    setsFinalValue: true,
    payload: "response",
    schema: availabilitySchema,
    json: { item_list: [{ item_id: itemId, unlist: false }] },
  }).catch((error: unknown) => {
    if (isItemStatusRefusal(error)) {
      throw itemNotReadyError();
    }
    if (ACTIVATION_REFUSALS.some((cause) => hasMarketplaceCause(error, cause))) {
      throw activationPendingError(error);
    }
    throw error;
  });

  if (
    result.failure_list?.length ||
    !result.success_list?.some((item) => item.item_id === itemId && !item.unlist)
  ) {
    const causes = recordUnconfirmedChange(
      { path: "/api/v2/product/unlist_item", itemId },
      result.failure_list,
    );
    throw marketplaceError("A Shopee não confirmou a ativação do anúncio com variações.", {
      retryable: true,
      ...(causes.length === 0 ? {} : { causes }),
      exhaustedMessage: activationRefusedMessage(failedReasons(result.failure_list)),
    });
  }
}

async function initializeModels(
  context: ShopeeContext,
  store: StoreCredentials,
  request: {
    itemId: number;
    grid: ReturnType<typeof variationGrid>;
    options: ShopeeModelPublishOptions;
  },
) {
  const { itemId, grid, options } = request;
  await editableItemStatus(context, store, itemId);
  const colorImageIds = await uploadOptionImages(context, grid.colorImages);
  await options.beforeInitVariations();
  try {
    await sendWhenItemCreated(context, async () => {
      await requestShop(context, {
        accessToken: store.accessToken,
        shopId: store.externalShopId,
        method: "POST",
        path: "/api/v2/product/init_tier_variation",
        payload: "response",
        schema: z.object({}).nullish(),
        json: {
          item_id: itemId,
          standardise_tier_variation: standardisedTiers(grid.tiers, colorImageIds),
          model: grid.combinations.map(({ targetId: _targetId, ...model }) => model),
        },
      });
    });
  } catch (error) {
    if (creationRefused(error)) {
      await options.variationsRejected();
    }

    if (isItemStatusRefusal(error) || isStillBeingCreated(error)) {
      throw itemNotReadyError();
    }

    throw error;
  }
}

export async function publishShopeeModels(
  context: ShopeeContext,
  store: StoreCredentials,
  request: {
    input: PublishProductInput;
    models: readonly ShopeeListingModel[];
    options: ShopeeModelPublishOptions;
  },
): Promise<PublishedShopeeModel[]> {
  const { input, models, options } = request;
  const grid = variationGrid(models);
  const parent = options.knownItemId
    ? {
        externalId: options.knownItemId,
        externalUrl: `https://shopee.com.br/product/${encodeURIComponent(store.externalShopId)}/${options.knownItemId}`,
        recovered: true as const,
      }
    : await publishProduct(
        context,
        store,
        { ...input, stock: 0 },
        {
          ...options,
          itemStatus: "UNLIST",
          variations: {
            barcodes: models.map(variationBarcode),
            options: grid.tiers.flatMap(({ option_list }) =>
              option_list.map(({ option }) => option),
            ),
          },
        },
      );
  const itemId = Number(parent.externalId);

  if (parent.recovered !== true) {
    await context.sleep(VARIATIONS_AFTER_CREATION_WAIT_IN_MS);
  }

  const variationsShown = await hasVariations(
    context,
    store,
    parent.externalId,
    options.variationsStarted,
  );

  // Variations an earlier attempt sent but Shopee never showed did not take: send them again.
  if (!variationsShown) {
    await initializeModels(context, store, { itemId, grid, options });
  }

  const confirmed = await confirmedModels(context, store, grid, parent);
  await options.recordModels(confirmed);
  await showItem(context, store, itemId);
  return confirmed;
}
