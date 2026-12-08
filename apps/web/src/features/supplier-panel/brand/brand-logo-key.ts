import { z } from "zod";

/**
 * Where the logo a supplier sends on Marca lives: its own storage folder, apart from the product
 * photos, so the photo clean-up (which removes files no product links) never takes it.
 */
export const BRAND_LOGO_PATH = "/api/marcas/logos";

export const BRAND_LOGO_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
} as const;

/** A phone photo of a printed logo still fits; a logo file is usually far smaller. */
export const MAX_BRAND_LOGO_BYTES = 5 * 1024 * 1024;

export const brandLogoPathSchema = z.object({
  supplierId: z.uuid(),
  fileName: z.string().regex(/^[0-9a-f-]{36}\.(png|jpg|webp)$/),
});
export type BrandLogoPath = z.infer<typeof brandLogoPathSchema>;

export function brandLogoStorageKey(path: BrandLogoPath): string {
  return `supplier-logos/${path.supplierId}/${path.fileName}`;
}

export function brandLogoUrl(applicationUrl: string, path: BrandLogoPath): string {
  return new URL(`${BRAND_LOGO_PATH}/${path.supplierId}/${path.fileName}`, applicationUrl).href;
}

/**
 * The storage key of a logo this supplier sent, or null for a link the team typed (another site)
 * and for a link into another supplier's folder, so replacing a logo never deletes someone else's.
 */
export function ownBrandLogoStorageKey(
  logoUrl: string | null,
  applicationUrl: string,
  supplierId: string,
): string | null {
  if (logoUrl === null) {
    return null;
  }
  const prefix = new URL(`${BRAND_LOGO_PATH}/`, applicationUrl).href;
  if (!logoUrl.startsWith(prefix)) {
    return null;
  }
  const [owner, fileName, ...rest] = logoUrl.slice(prefix.length).split("/");
  const parsed = brandLogoPathSchema.safeParse({ supplierId: owner, fileName });
  if (rest.length > 0 || !parsed.success || parsed.data.supplierId !== supplierId) {
    return null;
  }
  return brandLogoStorageKey(parsed.data);
}
