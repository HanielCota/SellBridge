import type { ShopeeAttributeAnswer } from "@sellbridge/shared/shopee-attributes";
import type { StoreCredentials } from "../types.ts";
import { attributeQuestions, type ShopeeAttributeQuestion } from "./attributes.ts";
import { readCategoryAttributes, recommendCategory } from "./catalog.ts";
import type { ShopeeContext } from "./client.ts";
import { uploadImages } from "./images.ts";

/** What the publication will send Shopee, as far as the category and its attributes go. */
export interface AttributeQuestionsInput {
  readonly title: string;
  /** The publication's photos; only the cover is sent, as publishing does to pick the category. */
  readonly imageUrls: readonly string[];
  readonly sheet: Readonly<Record<string, string>>;
  readonly answers: readonly ShopeeAttributeAnswer[];
}

/**
 * Asks Shopee for the category it would put the product in, the same way publishing does (title
 * and cover photo), and returns the mandatory attributes nothing answers yet.
 */
export async function readAttributeQuestions(
  context: ShopeeContext,
  store: StoreCredentials,
  input: AttributeQuestionsInput,
): Promise<ShopeeAttributeQuestion[]> {
  // Without a photo, Shopee picks the category from the title alone; publishing asks for the photo.
  const [cover] =
    input.imageUrls.length === 0 ? [] : await uploadImages(context, input.imageUrls.slice(0, 1));
  const category = await recommendCategory(context, store, input.title, cover ?? "");
  const attributes = await readCategoryAttributes(context, store, category.categoryId);
  return attributeQuestions(attributes, {
    sheet: input.sheet,
    answers: input.answers,
    categoryPath: category.path,
  });
}
