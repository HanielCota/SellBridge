import { logger } from "@sellbridge/shared/logger";
import { isNoBrand, normalizedBrandWords } from "@sellbridge/shared/product-brand";
import { readPackageMeasure } from "@sellbridge/shared/shipping-weight";
import { z } from "zod";
import { marketplaceError } from "../errors.ts";
import type { PublishProductInput, StoreCredentials } from "../types.ts";
import { chooseLeafBelow, type ShopeeCategory } from "./category-match.ts";
import { requestShop, type ShopeeContext } from "./client.ts";

const id = z.number().int().positive();
const BRAZILIAN_PORTUGUESE = "pt-br";
const candidateSchema = z.object({ category_id: z.array(id) });
const categoryTreeSchema = z.object({
  category_list: z.array(
    z.object({
      category_id: id,
      parent_category_id: z.number().int().nonnegative().nullish(),
      has_children: z.boolean(),
      original_category_name: z.string().nullish(),
      display_category_name: z.string().nullish(),
    }),
  ),
});
const translatedName = z.object({ language: z.string(), value: z.string() });
const fieldsSchema = z.object({
  list: z.array(
    z.object({
      category_id: id,
      attribute_tree: z
        .array(
          z.object({
            attribute_id: id,
            name: z.string(),
            mandatory: z.boolean(),
            multi_lang: z.array(translatedName).nullish(),
            attribute_info: z.object({ input_type: z.number().int() }),
            attribute_value_list: z
              .array(
                z.object({
                  value_id: id,
                  name: z.string(),
                  multi_lang: z.array(translatedName).nullish(),
                }),
              )
              .nullish(),
          }),
        )
        .nullish(),
    }),
  ),
});

const brandsSchema = z.object({
  brand_list: z.array(
    z.object({
      brand_id: z.number().int().nonnegative(),
      original_brand_name: z.string(),
      display_brand_name: z.string().optional(),
    }),
  ),
  has_next_page: z.boolean(),
  next_offset: z.number().int().optional(),
});

const channelsSchema = z.object({
  logistics_channel_list: z.array(
    z.object({
      logistics_channel_id: id,
      enabled: z.boolean(),
      force_enable: z.boolean().optional(),
      fee_type: z.string(),
      weight_limit: z
        .object({
          item_min_weight: z.number().optional(),
          item_max_weight: z.number().optional(),
        })
        .nullish(),
      item_max_dimension: z
        .object({
          height: z.number().optional(),
          width: z.number().optional(),
          length: z.number().optional(),
          dimension_sum: z.number().optional(),
          unit: z.string().optional(),
        })
        .nullish(),
    }),
  ),
});

const ATTRIBUTE_ALIASES: Readonly<Record<string, readonly string[]>> = {
  BRAND: ["marca", "brand"],
  MODEL: ["modelo", "model"],
  COLOR: ["cor", "color", "colour"],
  MAIN_COLOR: ["cor principal", "main color", "cor", "color"],
  SIZE: ["tamanho", "size"],
  MATERIAL: ["material"],
  GENDER: ["genero", "gender"],
};

/** Words in a Shopee category name that mark clothing or footwear ("Roupas Femininas", "Calçados"). */
const CLOTHING_OR_FOOTWEAR_STEMS = ["roupa", "calcado", "sapato"] as const;
/** Answers to a yes/no attribute that mean "no", once accents and case are gone. */
const NO_ANSWERS: ReadonlySet<string> = new Set(["nao", "no"]);
/** Guards the walk up the category tree against a parent loop in Shopee data. */
const MAX_CATEGORY_DEPTH = 10;

/** The leaf category a listing goes in, with the names from it up to the top of the tree. */
export interface ListingCategory {
  readonly categoryId: number;
  readonly path: readonly string[];
}

function normalizeName(name: string) {
  return normalizedBrandWords(name.replaceAll("_", " "));
}

function categoryFieldValues(attributes: Readonly<Record<string, string>>, name: string) {
  const normalized = normalizeName(name);
  return Object.entries(attributes)
    .find(
      ([key]) =>
        normalizeName(key) === normalized || ATTRIBUTE_ALIASES[key]?.includes(normalized) === true,
    )?.[1]
    ?.trim();
}

export function packageDimensions(input: PublishProductInput) {
  const attributes = input.mercadoLivreAttributes ?? {};
  const height = readPackageMeasure(attributes.SELLER_PACKAGE_HEIGHT ?? "", "cm");
  const width = readPackageMeasure(attributes.SELLER_PACKAGE_WIDTH ?? "", "cm");
  const length = readPackageMeasure(attributes.SELLER_PACKAGE_LENGTH ?? "", "cm");
  if (height === null || width === null || length === null) {
    return undefined;
  }

  return { package_height: height, package_width: width, package_length: length };
}

export async function recommendCategory(
  context: ShopeeContext,
  store: StoreCredentials,
  title: string,
  coverImage: string,
) {
  const result = await requestShop(context, {
    accessToken: store.accessToken,
    shopId: store.externalShopId,
    method: "GET",
    path: "/api/v2/product/category_recommend",
    payload: "response",
    schema: candidateSchema,
    query: { item_name: title, product_cover_image: coverImage },
  });
  if (result.category_id.length === 0) {
    throw marketplaceError(
      "A Shopee não encontrou uma categoria. Use um título que identifique o produto.",
      {
        retryable: false,
      },
    );
  }

  return firstLeafCategory(context, store, result.category_id, title);
}

const GENERAL_ONLY =
  "A Shopee só sugeriu categorias gerais para este produto. Escreva no título o tipo exato do produto (ex.: “Vestido midi de linho”) e publique de novo.";

function generalOnlyMessage(options: readonly string[]): string {
  if (options.length === 0) {
    return GENERAL_ONLY;
  }
  return `A Shopee só sugeriu categorias gerais para este produto. Escreva no título o tipo exato do produto, com o nome que a Shopee usa (${options.join(", ")}), e publique de novo.`;
}

function toShopeeCategory(
  category: z.output<typeof categoryTreeSchema>["category_list"][number],
): ShopeeCategory {
  const name = category.display_category_name ?? category.original_category_name ?? null;
  return {
    categoryId: category.category_id,
    parentCategoryId: category.parent_category_id ?? null,
    hasChildren: category.has_children,
    name: name === null || name.trim() === "" ? null : name.trim(),
  };
}

function listingCategory(
  categories: readonly ShopeeCategory[],
  categoryId: number,
): ListingCategory {
  const byId = new Map(categories.map((category) => [category.categoryId, category]));
  const path: string[] = [];
  let current = byId.get(categoryId);

  while (current !== undefined && path.length < MAX_CATEGORY_DEPTH) {
    if (current.name !== null) {
      path.push(current.name);
    }
    current = current.parentCategoryId === null ? undefined : byId.get(current.parentCategoryId);
  }

  return { categoryId, path };
}

function isClothingOrFootwear(path: readonly string[]): boolean {
  return path.some((name) =>
    normalizeName(name)
      .split(/[^a-z0-9]+/u)
      .some((word) => CLOTHING_OR_FOOTWEAR_STEMS.some((stem) => word.startsWith(stem))),
  );
}

// Shopee only accepts leaf categories on add_item, but category_recommend may suggest parents.
async function firstLeafCategory(
  context: ShopeeContext,
  store: StoreCredentials,
  recommended: readonly number[],
  title: string,
) {
  const tree = await requestShop(context, {
    accessToken: store.accessToken,
    shopId: store.externalShopId,
    method: "GET",
    path: "/api/v2/product/get_category",
    payload: "response",
    schema: categoryTreeSchema,
    query: { language: BRAZILIAN_PORTUGUESE },
  });
  const categories = tree.category_list.map(toShopeeCategory);
  const hasChildren = new Map(
    tree.category_list.map((category) => [category.category_id, category.has_children]),
  );
  const leaf = recommended.find((categoryId) => hasChildren.get(categoryId) === false);
  if (leaf !== undefined) {
    return listingCategory(categories, leaf);
  }

  if (recommended.some((categoryId) => !hasChildren.has(categoryId))) {
    throw marketplaceError(
      "A Shopee não retornou os dados necessários para confirmar a categoria deste produto. Tente publicar novamente em instantes.",
      { retryable: true },
    );
  }

  const choice = chooseLeafBelow(categories, recommended, title);
  if (choice.kind === "leaf") {
    logger.info("shopee.category_descended", { recommended, chosen: choice.categoryId });
    return listingCategory(categories, choice.categoryId);
  }
  logger.warn("shopee.category_general_only", { recommended, options: choice.options.length });
  throw marketplaceError(generalOnlyMessage(choice.options), { retryable: false });
}

type Category = z.output<typeof fieldsSchema>["list"][number];
type CategoryAttribute = NonNullable<Category["attribute_tree"]>[number];

/**
 * Shopee asks clothing and footwear in some categories whether they contain Bluetooth, Wi-Fi or
 * radio frequency (the Anatel question), and nothing in the product sheet answers it. Clothes and
 * shoes do not, so they get the "no" option Shopee lists; any other product still has to fill it.
 */
function radioFrequencyAnswer(
  attribute: CategoryAttribute,
  names: readonly string[],
  clothingOrFootwear: boolean,
) {
  const asksRadioFrequency = names.some((name) => normalizeName(name).includes("bluetooth"));
  if (!clothingOrFootwear || !asksRadioFrequency) {
    return undefined;
  }

  return attribute.attribute_value_list?.find((option) =>
    [option.name, ...(option.multi_lang ?? []).map((entry) => entry.value)].some((label) =>
      NO_ANSWERS.has(normalizeName(label)),
    ),
  );
}

function listingAttributes(
  category: Category,
  attributes: Readonly<Record<string, string>>,
  clothingOrFootwear: boolean,
) {
  return (category.attribute_tree ?? []).flatMap((attribute) => {
    const name =
      attribute.multi_lang?.find((entry) => entry.language.toLowerCase() === BRAZILIAN_PORTUGUESE)
        ?.value ?? attribute.name;
    const source =
      categoryFieldValues(attributes, name) ?? categoryFieldValues(attributes, attribute.name);
    const selected = source
      ? attribute.attribute_value_list?.find((option) =>
          [option.name, ...(option.multi_lang ?? []).map((entry) => entry.value)].some(
            (label) => normalizeName(label) === normalizeName(source),
          ),
        )
      : undefined;
    if (selected !== undefined) {
      return [
        {
          attribute_id: attribute.attribute_id,
          attribute_value_list: [{ value_id: selected.value_id }],
        },
      ];
    }

    if (source && [2, 3, 5].includes(attribute.attribute_info.input_type)) {
      return [
        {
          attribute_id: attribute.attribute_id,
          attribute_value_list: [{ value_id: 0, original_value_name: source }],
        },
      ];
    }

    const defaultAnswer = attribute.mandatory
      ? radioFrequencyAnswer(attribute, [name, attribute.name], clothingOrFootwear)
      : undefined;
    if (defaultAnswer !== undefined) {
      logger.info("shopee.radio_frequency_answered_no", {
        categoryId: category.category_id,
        attributeId: attribute.attribute_id,
      });
      return [
        {
          attribute_id: attribute.attribute_id,
          attribute_value_list: [{ value_id: defaultAnswer.value_id }],
        },
      ];
    }

    if (attribute.mandatory) {
      throw marketplaceError(
        `Preencha o atributo “${name}” exigido pela Shopee para este produto.`,
        {
          retryable: false,
        },
      );
    }

    return [];
  });
}

export async function readListingAttributes(
  context: ShopeeContext,
  store: StoreCredentials,
  listing: ListingCategory,
  input: PublishProductInput,
) {
  const { categoryId } = listing;
  const response = await requestShop(context, {
    accessToken: store.accessToken,
    shopId: store.externalShopId,
    method: "GET",
    path: "/api/v2/product/get_attribute_tree",
    payload: "response",
    schema: fieldsSchema,
    query: { category_id_list: String(categoryId), language: BRAZILIAN_PORTUGUESE },
  });
  const category = response.list.find((entry) => entry.category_id === categoryId);
  if (category === undefined) {
    throw marketplaceError("A Shopee não informou os atributos da categoria deste produto.", {
      retryable: false,
    });
  }

  return listingAttributes(
    category,
    input.mercadoLivreAttributes ?? {},
    isClothingOrFootwear(listing.path),
  );
}

export async function readListingBrand(
  context: ShopeeContext,
  store: StoreCredentials,
  categoryId: number,
  brand: string | undefined,
) {
  if (isNoBrand(brand)) {
    return { brand_id: 0, original_brand_name: "No Brand" };
  }

  const expected = normalizedBrandWords(brand ?? "");
  let offset = 0;
  for (let page = 0; page < 25; page += 1) {
    const result = await requestShop(context, {
      accessToken: store.accessToken,
      shopId: store.externalShopId,
      method: "GET",
      path: "/api/v2/product/get_brand_list",
      payload: "response",
      schema: brandsSchema,
      query: {
        category_id: String(categoryId),
        offset: String(offset),
        page_size: "100",
        status: "1",
        language: BRAZILIAN_PORTUGUESE,
      },
    });
    const match = result.brand_list.find((entry) =>
      [entry.original_brand_name, entry.display_brand_name ?? ""].some(
        (name) => normalizedBrandWords(name) === expected,
      ),
    );
    if (match !== undefined) {
      return { brand_id: match.brand_id, original_brand_name: match.original_brand_name };
    }

    if (!result.has_next_page || result.next_offset === undefined || result.next_offset <= offset) {
      break;
    }

    offset = result.next_offset;
  }

  throw marketplaceError(
    "A marca do produto não foi encontrada na categoria da Shopee. Confira a marca no cadastro.",
    {
      retryable: false,
    },
  );
}

function withinLimit(value: number, maximum: number | undefined): boolean {
  return maximum === undefined || maximum <= 0 || value <= maximum;
}

function canUseChannel(
  channel: z.output<typeof channelsSchema>["logistics_channel_list"][number],
  weight: number,
  dimensions: ReturnType<typeof packageDimensions>,
) {
  if (
    weight < (channel.weight_limit?.item_min_weight ?? 0) ||
    !withinLimit(weight, channel.weight_limit?.item_max_weight)
  ) {
    return false;
  }

  if (channel.fee_type === "FIXED_DEFAULT_PRICE") {
    return true;
  }

  if (channel.fee_type !== "SIZE_INPUT" || dimensions === undefined) {
    return false;
  }

  const limits = channel.item_max_dimension;
  return (
    withinLimit(dimensions.package_height, limits?.height) &&
    withinLimit(dimensions.package_width, limits?.width) &&
    withinLimit(dimensions.package_length, limits?.length) &&
    withinLimit(
      dimensions.package_height + dimensions.package_width + dimensions.package_length,
      limits?.dimension_sum,
    )
  );
}

export async function readListingChannels(
  context: ShopeeContext,
  store: StoreCredentials,
  weight: number,
  dimensions: ReturnType<typeof packageDimensions>,
) {
  const response = await requestShop(context, {
    accessToken: store.accessToken,
    shopId: store.externalShopId,
    method: "GET",
    path: "/api/v2/logistics/get_channel_list",
    payload: "response",
    schema: channelsSchema,
  });
  const active = response.logistics_channel_list.filter((channel) => channel.enabled);
  const usable = active.filter((channel) => canUseChannel(channel, weight, dimensions));
  if (
    usable.length === 0 ||
    active.some((channel) => channel.force_enable && !usable.includes(channel))
  ) {
    throw marketplaceError(
      "Nenhum canal de envio compatível na Shopee. Confira os canais ativos e informe o peso e as dimensões da embalagem.",
      { retryable: false },
    );
  }

  return usable.map((channel) => ({ logistic_id: channel.logistics_channel_id, enabled: true }));
}
