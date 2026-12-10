import type { ShopeeAttributeAnswer } from "@sellbridge/shared/shopee-attributes";
import type { StoreCredentials } from "../types.ts";
import { attributeQuestions, type ShopeeAttributeQuestion } from "./attributes.ts";
import {
  chosenCategory,
  type ListingCategory,
  readCategoryAttributes,
  recommendCategory,
} from "./catalog.ts";
import type { ShopeeContext } from "./client.ts";
import { uploadImages } from "./images.ts";

/** What the publication will send Shopee, as far as the category and its attributes go. */
export interface AttributeQuestionsInput {
  readonly title: string;
  /** The publication's photos; only the cover is sent, as publishing does to pick the category. */
  readonly imageUrls: readonly string[];
  readonly sheet: Readonly<Record<string, string>>;
  readonly answers: readonly ShopeeAttributeAnswer[];
  /** The category the reseller picked; null to ask Shopee for one, as publishing does. */
  readonly categoryId: number | null;
}

async function questionCategory(
  context: ShopeeContext,
  store: StoreCredentials,
  input: AttributeQuestionsInput,
): Promise<ListingCategory> {
  if (input.categoryId !== null) {
    return chosenCategory(context, store, input.categoryId);
  }
  // Without a photo, Shopee picks the category from the title alone; publishing asks for the photo.
  const [cover] =
    input.imageUrls.length === 0 ? [] : await uploadImages(context, input.imageUrls.slice(0, 1));
  return recommendCategory(context, store, input.title, cover ?? "");
}

/**
 * The mandatory attributes nothing answers yet, in the category the reseller picked or, without a
 * pick, the one Shopee suggests the same way publishing asks (title and cover photo).
 */
export async function readAttributeQuestions(
  context: ShopeeContext,
  store: StoreCredentials,
  input: AttributeQuestionsInput,
): Promise<ShopeeAttributeQuestion[]> {
  const category = await questionCategory(context, store, input);
  const attributes = await readCategoryAttributes(context, store, category.categoryId);
  return attributeQuestions(attributes, {
    sheet: input.sheet,
    answers: input.answers,
    categoryPath: category.path,
  });
}
