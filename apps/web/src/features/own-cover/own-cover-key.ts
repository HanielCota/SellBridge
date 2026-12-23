import { z } from "zod";

/** Where the cover a reseller sent lives, and the public link the marketplaces fetch it from. */
export const OWN_COVER_PATH = "/api/publicacao/foto-propria";

/** The Shopee limit for one photo (decision of 22/12/2026). */
export const MAX_OWN_COVER_BYTES = 10 * 1024 * 1024;

/** `<product>_<random>.jpg`: the product in the name keeps a photo from going to another one. */
export const ownCoverFileSchema = z
  .string()
  .regex(/^[0-9a-f-]{36}_[0-9a-f-]{36}\.jpg$/, "Foto inválida. Envie a foto de novo.");

/** An account made by sign-up has a random id of letters and digits; only seeded ones are UUIDs. */
const tenantFolderSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const ownCoverPathSchema = z.object({
  tenantId: tenantFolderSchema,
  fileName: ownCoverFileSchema,
});
export type OwnCoverPath = z.infer<typeof ownCoverPathSchema>;

export function ownCoverFolder(tenantId: string): string {
  return `own-covers/${tenantId}`;
}

export function ownCoverStorageKey({ tenantId, fileName }: OwnCoverPath): string {
  return `${ownCoverFolder(tenantId)}/${fileName}`;
}

export function ownCoverPublicPath({ tenantId, fileName }: OwnCoverPath): string {
  return `${OWN_COVER_PATH}/${tenantId}/${fileName}`;
}

export function isOwnCoverOfProduct(fileName: string, productId: string): boolean {
  return ownCoverFileSchema.safeParse(fileName).success && fileName.startsWith(`${productId}_`);
}
