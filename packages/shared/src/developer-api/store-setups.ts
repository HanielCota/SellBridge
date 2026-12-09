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
  })
  .strict();

export type StoreSetupPlan = z.infer<typeof storeSetupPlanSchema>;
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
]);
