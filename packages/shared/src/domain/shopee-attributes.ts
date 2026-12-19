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
  return `${SHOPEE_ATTRIBUTE_REFUSAL_START} “${attributeName}” exigido pela Shopee. Toque em “Completar e publicar”.`;
}

/** Opening words of the refusal, older publications included, that the card offers to pick. */
const SHOPEE_NO_CATEGORY_REFUSAL_START = "A Shopee não encontrou uma categoria";
const SHOPEE_CATEGORY_GONE_REFUSAL_START = "A categoria escolhida para este produto";

/** Why the listing could not go to Shopee: Shopee suggested no category for it. */
export const SHOPEE_NO_CATEGORY_REFUSAL = `${SHOPEE_NO_CATEGORY_REFUSAL_START} para este produto. Toque em “Escolher categoria” e diga onde ele fica na Shopee.`;

/** Why the listing could not go to Shopee: the category the reseller picked left Shopee's list. */
export const SHOPEE_CATEGORY_GONE_REFUSAL = `${SHOPEE_CATEGORY_GONE_REFUSAL_START} saiu da lista da Shopee. Toque em “Escolher categoria” e escolha outra.`;

/** Whether a failed publication needs the reseller to pick its Shopee category. */
export function isShopeeCategoryRefusal(reason: string | null): boolean {
  return (
    reason !== null &&
    (reason.startsWith(SHOPEE_NO_CATEGORY_REFUSAL_START) ||
      reason.startsWith(SHOPEE_CATEGORY_GONE_REFUSAL_START))
  );
}

/**
 * How every notice of a publication Shopee banned starts. The colon keeps it apart from the
 * refusal "A Shopee bloqueou este anúncio (banido, apagado ou em análise)", which a retry fixes.
 */
export const SHOPEE_BANNED_NOTICE_START = "A Shopee bloqueou este anúncio:";

/** How the banned notice stored before 19/12/2026 started; such rows are still in the database. */
export const SHOPEE_BANNED_LEGACY_NOTICE_START = "A Shopee bloqueou este anúncio e ele saiu do ar.";

/**
 * What the reseller does about a banned item. "Tentar de novo" would publish a copy of the same
 * item beside the banned one, which Shopee may punish as a repeated listing, so the notice sends
 * to deleting the publication (and the banned item with it) and publishing again.
 */
export const SHOPEE_BANNED_NEXT_STEP = "Para vender de novo, exclua e publique outra vez.";

/** The notice of a banned publication when Shopee gives no reason through the API. */
export const SHOPEE_BANNED_NOTICE = `${SHOPEE_BANNED_NOTICE_START} o motivo está na Central do Vendedor da Shopee.\n${SHOPEE_BANNED_NEXT_STEP}`;

/** The banned notice stored before 19/12/2026, which offered "Tentar de novo". */
const SHOPEE_BANNED_RETRY_NOTICE = `${SHOPEE_BANNED_LEGACY_NOTICE_START} O motivo está na Central do Vendedor da Shopee. Para vender o produto de novo, clique em Tentar de novo ou remova a publicação.`;

/** Whether a failed publication ended because Shopee banned its item. */
export function isShopeeBannedNotice(reason: string | null): boolean {
  return (
    reason !== null &&
    (reason.startsWith(SHOPEE_BANNED_NOTICE_START) ||
      reason.startsWith(SHOPEE_BANNED_LEGACY_NOTICE_START))
  );
}

/**
 * The refusal as the card shows it: an older "no category" text, stored before the category
 * pick existed, reads as today's, which names the button that fixes it; so does an older banned
 * notice, which named the retry.
 */
export function currentShopeeRefusal(reason: string | null): string | null {
  if (reason?.startsWith(SHOPEE_NO_CATEGORY_REFUSAL_START) === true) {
    return SHOPEE_NO_CATEGORY_REFUSAL;
  }
  if (reason === SHOPEE_BANNED_RETRY_NOTICE) {
    return SHOPEE_BANNED_NOTICE;
  }
  return reason;
}

/** A Shopee category the reseller picked: Shopee's own numeric id. */
export const shopeeCategoryIdSchema = z.number().int().positive();

/** Longest search typed in the category picker; Shopee's longest category path fits easily. */
export const SHOPEE_CATEGORY_SEARCH_MAX_LENGTH = 80;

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
