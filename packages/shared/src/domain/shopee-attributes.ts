import { z } from "zod";

/** A category asks a handful of mandatory questions; far above any real Shopee category. */
export const MAX_SHOPEE_ATTRIBUTE_ANSWERS = 50;
/** Shopee's free-text attribute values are short; the longest label in the tree fits easily. */
export const SHOPEE_ATTRIBUTE_TEXT_MAX_LENGTH = 100;

/**
 * The reseller's answer to a mandatory Shopee attribute the product sheet does not answer: one of
 * the options Shopee lists (`valueId`) or, where Shopee takes typed values, a short text.
 */
export const shopeeAttributeAnswerSchema = z
  .object({
    attributeId: z.number().int().positive(),
    valueId: z.number().int().positive().nullable(),
    text: z.string().trim().min(1).max(SHOPEE_ATTRIBUTE_TEXT_MAX_LENGTH).nullable(),
  })
  .refine((answer) => (answer.valueId === null) !== (answer.text === null), {
    message: "Escolha uma opção ou escreva a resposta.",
  });
export type ShopeeAttributeAnswer = z.infer<typeof shopeeAttributeAnswerSchema>;

export const shopeeAttributeAnswersSchema = z
  .array(shopeeAttributeAnswerSchema)
  .max(MAX_SHOPEE_ATTRIBUTE_ANSWERS)
  .refine(
    (answers) => new Set(answers.map((answer) => answer.attributeId)).size === answers.length,
    { message: "Cada pergunta da Shopee tem uma resposta só." },
  );

/** One answer per attribute: the newer answers replace the older ones for the same attribute. */
export function mergeShopeeAttributeAnswers(
  previous: readonly ShopeeAttributeAnswer[],
  next: readonly ShopeeAttributeAnswer[],
): ShopeeAttributeAnswer[] {
  const replaced = new Set(next.map((answer) => answer.attributeId));
  return [...previous.filter((answer) => !replaced.has(answer.attributeId)), ...next];
}

/** Opening words of the refusal, older publications included, that the card offers to answer. */
const SHOPEE_ATTRIBUTE_REFUSAL_START = "Preencha o atributo";

/** Why Shopee would refuse the listing: a mandatory attribute nothing answered. */
export function shopeeAttributeRefusal(attributeName: string): string {
  return `${SHOPEE_ATTRIBUTE_REFUSAL_START} “${attributeName}” exigido pela Shopee. Toque em “Responder à Shopee” e publique de novo.`;
}

/** Whether a failed publication was refused for an unanswered Shopee attribute. */
export function isShopeeAttributeRefusal(reason: string | null): boolean {
  return reason !== null && reason.startsWith(SHOPEE_ATTRIBUTE_REFUSAL_START);
}

/**
 * The answers a listing stored, read back from the database: none when nothing was stored, null
 * when the stored value does not hold valid answers (the caller logs it and asks again).
 */
export function readShopeeAttributeAnswers(stored: unknown): ShopeeAttributeAnswer[] | null {
  if (stored === null || stored === undefined) {
    return [];
  }
  const parsed = shopeeAttributeAnswersSchema.safeParse(stored);
  return parsed.success ? parsed.data : null;
}
