import { z } from "zod";
import {
  listingDescriptionSchema,
  listingPriceCentsSchema,
  listingTitleSchema,
} from "../schemas/index.ts";
import { shopeeAttributeAnswersSchema } from "../domain/shopee-attributes.ts";

const logoSchema = z
  .object({
    mime: z.enum(["image/jpeg", "image/png"]),
    base64: z.base64().min(4).max(32_768),
  })
  .strict();

export const storeSetupProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().min(1).max(500).optional(),
    logo: logoSchema.optional(),
  })
  .strict()
  .refine((profile) => Object.values(profile).some((value) => value !== undefined), {
    message: "Informe o nome, a descrição ou o logo da loja.",
  });

export const STORE_SETUP_DISCOUNT_MIN_PERCENT = 5;
export const STORE_SETUP_DISCOUNT_MAX_PERCENT = 50;

/**
 * A Shopee shop discount on every published product, created once the products are live. It
 * starts about an hour later (Shopee's minimum) and runs for almost 180 days (its maximum).
 */
export const storeSetupPromotionSchema = z
  .object({
    discountPercent: z
      .number()
      .int()
      .min(STORE_SETUP_DISCOUNT_MIN_PERCENT, "Use um desconto de pelo menos 5%.")
      .max(STORE_SETUP_DISCOUNT_MAX_PERCENT, "Use um desconto de no máximo 50%."),
  })
  .strict();

const productSchema = z
  .object({
    productId: z.uuid(),
    title: listingTitleSchema,
    description: listingDescriptionSchema,
    priceCents: listingPriceCentsSchema,
    shopeeAttributeAnswers: shopeeAttributeAnswersSchema.optional(),
  })
  .strict();

export const storeSetupPlanSchema = z
  .object({
    subject: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .describe("Identificador da aluna na ponte da Loja Pronta."),
    supplierId: z.uuid(),
    products: z
      .array(productSchema)
      .length(5, "Escolha cinco produtos.")
      .refine(
        (products) => new Set(products.map(({ productId }) => productId)).size === products.length,
        { message: "Escolha cinco produtos diferentes." },
      ),
    profile: storeSetupProfileSchema.optional(),
    promotion: storeSetupPromotionSchema.optional(),
  })
  .strict();

export type StoreSetupPlan = z.infer<typeof storeSetupPlanSchema>;
export type StoreSetupPromotion = z.infer<typeof storeSetupPromotionSchema>;

/**
 * Loja Pronta templates hold up to twenty products (each size or colour a supplier lists as its
 * own product counts as one); the automatic mode publishes the ones in stock.
 */
export const AUTOMATIC_SETUP_MAX_PRODUCTS = 20;

/** `POST /store-setups` body limit: twenty full descriptions (up to 5,000 characters each) and a logo. */
export const STORE_SETUP_MAX_BODY_BYTES = 256 * 1024;

/**
 * A plan as stored: an automatic setup may hold 1 to 20 products, an approval setup always 5.
 * Readers of stored plans (the profile worker) parse with this one.
 */
export const storedStoreSetupPlanSchema = storeSetupPlanSchema.extend({
  products: z
    .array(productSchema)
    .min(1, "Escolha ao menos um produto.")
    .max(
      AUTOMATIC_SETUP_MAX_PRODUCTS,
      `Escolha no máximo ${AUTOMATIC_SETUP_MAX_PRODUCTS} produtos.`,
    )
    .refine(
      (products) => new Set(products.map(({ productId }) => productId)).size === products.length,
      { message: "Escolha produtos diferentes." },
    ),
});

/**
 * `POST /store-setups` body: today's approval plan (`mode` left out or "approval"), or an
 * automatic plan that publishes with no approval page under the partner publish authorization.
 */
export const storeSetupRequestSchema = z.union([
  storeSetupPlanSchema.extend({ mode: z.literal("approval").optional() }),
  storedStoreSetupPlanSchema.extend({ mode: z.literal("automatic") }),
]);

export type StoreSetupRequest = z.infer<typeof storeSetupRequestSchema>;
export type StoreSetupProfile = z.infer<typeof storeSetupProfileSchema>;

export const storeSetupStatusSchema = z.enum([
  "awaiting_approval",
  "expired",
  "queued",
  "completed",
  "partial",
  "failed",
]);

export const storeSetupResultStatusSchema = z.enum([
  "awaiting_approval",
  "queued",
  "completed",
  "failed",
  "skipped",
]);
