import { z } from "zod";
import { marketplaceError } from "../errors.ts";
import type {
  PublishedShopeeModel,
  PublishProductInput,
  ShopeeListingModel,
  ShopeeModelPublishOptions,
  StoreCredentials,
} from "../types.ts";
import { requestShop, type ShopeeContext } from "./client.ts";
import { uploadOptionImages } from "./images.ts";
import {
  creationRefused,
  priceInReais,
  publishProduct,
  shopeeGtin,
  stockQuantity,
} from "./listings.ts";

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
        "Preencha a cor e o tamanho das variações no catálogo do fornecedor.",
        {
          retryable: false,
        },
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
      "Confira as cores e tamanhos da grade. A Shopee aceita até 50 combinações diferentes.",
      {
        retryable: false,
      },
    );
  }

  return {
    tiers: tiers.map(({ name, option_list }) => ({ name, option_list })),
    colorImages: colorImages(models, tiers[0]?.field === "color" ? tiers[0].option_list : []),
    combinations,
  };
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

function confirmedModels(
  actual: z.output<typeof modelListSchema>,
  expected: ReturnType<typeof variationGrid>,
  parent: { externalId: string; externalUrl: string | null },
): PublishedShopeeModel[] {
  const tiers = currentTiers(actual);
  const rows = actual.model ?? [];
  const bySku = new Map(rows.map((row) => [row.model_sku, row]));
  const ids = new Set(rows.map(({ model_id }) => model_id));
  const confirmed = expected.combinations.flatMap(({ targetId, model_sku, tier_index }) => {
    const row = bySku.get(model_sku);

    if (!row || row.model_id === 0 || row.tier_index?.length !== tiers.length) {
      return [];
    }

    const options = new Map(
      tiers.map(({ name, option_list }, index) => [
        name,
        option_list[row.tier_index?.[index] ?? -1]?.option,
      ]),
    );
    const matches = expected.tiers.every(
      ({ name, option_list }, index) =>
        options.get(name) === option_list[tier_index[index] ?? -1]?.option,
    );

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
    throw marketplaceError(
      "A Shopee ainda não confirmou todas as cores e tamanhos deste anúncio.",
      {
        retryable: true,
      },
    );
  }

  return confirmed;
}

async function showItem(
  context: ShopeeContext,
  store: StoreCredentials,
  itemId: number,
  recovering: boolean,
) {
  if (recovering) {
    const result = await requestShop(context, {
      accessToken: store.accessToken,
      shopId: store.externalShopId,
      method: "GET",
      path: "/api/v2/product/get_item_base_info",
      payload: "response",
      schema: itemStatusSchema,
      query: { item_id_list: String(itemId) },
    });

    if (result.item_list.some((item) => item.item_id === itemId && item.item_status === "NORMAL")) {
      return;
    }
  }

  const result = await requestShop(context, {
    accessToken: store.accessToken,
    shopId: store.externalShopId,
    method: "POST",
    path: "/api/v2/product/unlist_item",
    payload: "response",
    schema: availabilitySchema,
    json: { item_list: [{ item_id: itemId, unlist: false }] },
  });

  if (
    result.failure_list?.length ||
    !result.success_list?.some((item) => item.item_id === itemId && !item.unlist)
  ) {
    throw marketplaceError("A Shopee não confirmou a ativação do anúncio com variações.", {
      retryable: true,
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
  const colorImageIds = await uploadOptionImages(context, grid.colorImages);
  await options.beforeInitVariations();
  try {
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
  } catch (error) {
    if (creationRefused(error)) {
      await options.variationsRejected();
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
      }
    : await publishProduct(
        context,
        store,
        {
          ...input,
          stock: 0,
          mercadoLivreAttributes: { ...input.mercadoLivreAttributes, GTIN: "" },
        },
        { ...options, itemStatus: "UNLIST" },
      );
  const itemId = Number(parent.externalId);
  let current = await readModels(context, store, parent.externalId);

  if (currentTiers(current).length === 0 && !options.variationsStarted) {
    await initializeModels(context, store, { itemId, grid, options });
    current = await readModels(context, store, parent.externalId);
  }

  const confirmed = confirmedModels(current, grid, parent);
  await options.recordModels(confirmed);
  await showItem(context, store, itemId, options.knownItemId !== undefined);
  return confirmed;
}
