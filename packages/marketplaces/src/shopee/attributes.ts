import { logger } from "@sellbridge/shared/logger";
import { normalizedBrandWords } from "@sellbridge/shared/product-brand";
import {
  type ShopeeAttributeAnswer,
  shopeeAttributeRefusal,
} from "@sellbridge/shared/shopee-attributes";
import { z } from "zod";
import { marketplaceError } from "../errors.ts";

const id = z.number().int().positive();
const translatedName = z.object({ language: z.string(), value: z.string() });

export const BRAZILIAN_PORTUGUESE = "pt-br";

export const categoryAttributesSchema = z.object({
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

export type CategoryAttributes = z.output<typeof categoryAttributesSchema>["list"][number];
type CategoryAttribute = NonNullable<CategoryAttributes["attribute_tree"]>[number];
type AttributeOption = NonNullable<CategoryAttribute["attribute_value_list"]>[number];
type AttributeEntry = {
  attribute_id: number;
  attribute_value_list: [{ value_id: number; original_value_name?: string }];
};

const ATTRIBUTE_ALIASES: Readonly<Record<string, readonly string[]>> = {
  BRAND: ["marca", "brand"],
  MODEL: ["modelo", "model"],
  COLOR: ["cor", "color", "colour"],
  MAIN_COLOR: ["cor principal", "main color", "cor", "color"],
  SIZE: ["tamanho", "size"],
  MATERIAL: ["material"],
  GENDER: ["genero", "gender"],
};

/** Input types where Shopee takes a typed value (`original_value_name`) besides its own options. */
const TYPED_VALUE_INPUT_TYPES: ReadonlySet<number> = new Set([2, 3, 5]);

/**
 * Words in a Shopee category name that mark electronics, where the radio frequency question has
 * no safe default (decision of 04/12/2026). Matched at the start of each word.
 */
const ELECTRONIC_STEMS = [
  "eletronic",
  "eletrodomest",
  "eletroportat",
  "celular",
  "smartphone",
  "telefon",
  "computador",
  "informatic",
  "notebook",
  "tablet",
  "audio",
  "fone",
  "camera",
  "drone",
  "videogame",
  "game",
  "console",
  "televis",
  "smartwatch",
] as const;
const ELECTRONIC_PHRASES = ["relogio inteligente", "relogios inteligentes"] as const;

/** Answers to a yes/no attribute that mean "no", once accents and case are gone. */
const NO_ANSWERS: ReadonlySet<string> = new Set(["nao", "no"]);

function normalizeName(name: string) {
  return normalizedBrandWords(name.replaceAll("_", " "));
}

function sheetValue(sheet: Readonly<Record<string, string>>, name: string) {
  const normalized = normalizeName(name);
  return Object.entries(sheet)
    .find(
      ([key]) =>
        normalizeName(key) === normalized || ATTRIBUTE_ALIASES[key]?.includes(normalized) === true,
    )?.[1]
    ?.trim();
}

function portugueseName(entry: {
  name: string;
  multi_lang?: readonly { language: string; value: string }[] | null | undefined;
}) {
  return (
    entry.multi_lang?.find((item) => item.language.toLowerCase() === BRAZILIAN_PORTUGUESE)?.value ??
    entry.name
  );
}

function optionLabels(option: AttributeOption) {
  return [option.name, ...(option.multi_lang ?? []).map((entry) => entry.value)];
}

/** Whether the category path (leaf up to top) is one of the electronics ones. */
export function isElectronicCategory(path: readonly string[]): boolean {
  return path.some((name) => {
    const normalized = normalizeName(name);
    if (ELECTRONIC_PHRASES.some((phrase) => normalized.includes(phrase))) {
      return true;
    }
    return normalized
      .split(/[^a-z0-9]+/u)
      .some((word) => ELECTRONIC_STEMS.some((stem) => word.startsWith(stem)));
  });
}

/**
 * Outside electronics, a product does not carry Bluetooth, Wi-Fi or radio frequency (the Anatel
 * question), so it gets the "no" option Shopee lists; electronics have to be answered.
 */
function radioFrequencyNo(attribute: CategoryAttribute, electronic: boolean) {
  const asksRadioFrequency = [portugueseName(attribute), attribute.name].some((name) =>
    normalizeName(name).includes("bluetooth"),
  );
  if (electronic || !asksRadioFrequency) {
    return undefined;
  }
  return attribute.attribute_value_list?.find((option) =>
    optionLabels(option).some((label) => NO_ANSWERS.has(normalizeName(label))),
  );
}

function fromSheet(attribute: CategoryAttribute, sheet: Readonly<Record<string, string>>) {
  const source = sheetValue(sheet, portugueseName(attribute)) ?? sheetValue(sheet, attribute.name);
  if (source === undefined || source === "") {
    return undefined;
  }
  const selected = attribute.attribute_value_list?.find((option) =>
    optionLabels(option).some((label) => normalizeName(label) === normalizeName(source)),
  );
  if (selected !== undefined) {
    return attributeEntry(attribute, { value_id: selected.value_id });
  }
  if (TYPED_VALUE_INPUT_TYPES.has(attribute.attribute_info.input_type)) {
    return attributeEntry(attribute, { value_id: 0, original_value_name: source });
  }
  return undefined;
}

function fromAnswer(attribute: CategoryAttribute, answers: readonly ShopeeAttributeAnswer[]) {
  const answer = answers.find((candidate) => candidate.attributeId === attribute.attribute_id);
  if (answer === undefined) {
    return undefined;
  }
  // An option from another category's list would be refused: only this attribute's own count.
  if (answer.valueId !== null) {
    const listed = attribute.attribute_value_list?.some(
      (option) => option.value_id === answer.valueId,
    );
    return listed === true ? attributeEntry(attribute, { value_id: answer.valueId }) : undefined;
  }
  if (answer.text !== null && TYPED_VALUE_INPUT_TYPES.has(attribute.attribute_info.input_type)) {
    return attributeEntry(attribute, { value_id: 0, original_value_name: answer.text });
  }
  return undefined;
}

function attributeEntry(
  attribute: CategoryAttribute,
  value: AttributeEntry["attribute_value_list"][0],
): AttributeEntry {
  return { attribute_id: attribute.attribute_id, attribute_value_list: [value] };
}

/** Where the publication's product data comes from when Shopee's attributes are matched. */
export interface AttributeSources {
  /** The product sheet: attribute ids (BRAND, MODEL…) or names and their values. */
  readonly sheet: Readonly<Record<string, string>>;
  /** What the reseller answered on the publish screen or on the failed card. */
  readonly answers: readonly ShopeeAttributeAnswer[];
  /** The category path from the leaf up, to tell electronics apart. */
  readonly categoryPath: readonly string[];
}

/** The attribute list for add_item, or a refusal naming the first mandatory one left unanswered. */
export function listingAttributes(category: CategoryAttributes, sources: AttributeSources) {
  const electronic = isElectronicCategory(sources.categoryPath);
  return (category.attribute_tree ?? []).flatMap((attribute) => {
    const answered = fromSheet(attribute, sources.sheet) ?? fromAnswer(attribute, sources.answers);
    if (answered !== undefined) {
      return [answered];
    }
    if (!attribute.mandatory) {
      return [];
    }

    const no = radioFrequencyNo(attribute, electronic);
    if (no !== undefined) {
      logger.info("shopee.radio_frequency_answered_no", {
        categoryId: category.category_id,
        attributeId: attribute.attribute_id,
      });
      return [attributeEntry(attribute, { value_id: no.value_id })];
    }

    throw marketplaceError(shopeeAttributeRefusal(portugueseName(attribute)), {
      retryable: false,
    });
  });
}

/** A mandatory Shopee attribute the product sheet does not answer, as the reseller sees it. */
export interface ShopeeAttributeQuestion {
  readonly attributeId: number;
  readonly label: string;
  /** "choice": one of `options`; "text": typed, with `options` as suggestions when Shopee has any. */
  readonly kind: "choice" | "text";
  readonly options: readonly { readonly valueId: number; readonly label: string }[];
  /** The answer already given, or the "no" non-electronics get; the reseller confirms it. */
  readonly suggestedValueId: number | null;
  readonly suggestedText: string | null;
}

function question(
  attribute: CategoryAttribute,
  answers: readonly ShopeeAttributeAnswer[],
  electronic: boolean,
): ShopeeAttributeQuestion | null {
  const options = (attribute.attribute_value_list ?? []).map((option) => ({
    valueId: option.value_id,
    label: portugueseName(option),
  }));
  const typed = TYPED_VALUE_INPUT_TYPES.has(attribute.attribute_info.input_type);
  if (options.length === 0 && !typed) {
    return null;
  }

  const given = answers.find((answer) => answer.attributeId === attribute.attribute_id);
  const givenValue = options.some((option) => option.valueId === given?.valueId)
    ? (given?.valueId ?? null)
    : null;
  return {
    attributeId: attribute.attribute_id,
    label: portugueseName(attribute),
    kind: options.length > 0 ? "choice" : "text",
    options,
    suggestedValueId: givenValue ?? radioFrequencyNo(attribute, electronic)?.value_id ?? null,
    suggestedText: typed ? (given?.text ?? null) : null,
  };
}

/**
 * The mandatory attributes the product sheet leaves unanswered, for the reseller to answer before
 * publishing. Attributes the screen cannot ask (no options and no typed value) are left out: they
 * still refuse the publication with their name.
 */
export function attributeQuestions(
  category: CategoryAttributes,
  sources: AttributeSources,
): ShopeeAttributeQuestion[] {
  const electronic = isElectronicCategory(sources.categoryPath);
  return (category.attribute_tree ?? []).flatMap((attribute) => {
    if (!attribute.mandatory || fromSheet(attribute, sources.sheet) !== undefined) {
      return [];
    }
    const asked = question(attribute, sources.answers, electronic);
    if (asked === null) {
      logger.warn("shopee.attribute_not_askable", {
        categoryId: category.category_id,
        attributeId: attribute.attribute_id,
        inputType: attribute.attribute_info.input_type,
      });
      return [];
    }
    return [asked];
  });
}
