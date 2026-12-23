import {
  downloadPublicImage,
  photoDifference,
  publicPhotoUrl,
  resolveHostWithDns,
} from "@sellbridge/marketplaces";
import { validationError } from "@sellbridge/shared/errors";
import { COVER_TOO_SIMILAR_BELOW } from "@sellbridge/shared/listing-ai";
import { logger } from "@sellbridge/shared/logger";
import {
  PRODUCT_IMAGE_PATH,
  productImagePathSchema,
  productImageStorageKey,
} from "@/features/supplier-panel/catalog/product-image-key";
import { fileStorage } from "@/lib/server/storage";

/** Supplier photos downloaded at once, so a product with twenty does not hold them all. */
const BATCH_SIZE = 5;

/** The storage key of a photo the supplier sent to this site, null when it lives elsewhere. */
function storedPhotoKey(source: string, applicationUrl: string): string | null {
  const url = URL.parse(source);

  if (url === null || url.origin !== new URL(applicationUrl).origin) {
    return null;
  }

  const [supplierId, fileName, ...rest] = url.pathname
    .slice(PRODUCT_IMAGE_PATH.length + 1)
    .split("/");
  const path = productImagePathSchema.safeParse({ supplierId, fileName });
  const isPhoto = url.pathname.startsWith(`${PRODUCT_IMAGE_PATH}/`) && rest.length === 0;
  return isPhoto && path.success ? productImageStorageKey(path.data) : null;
}

const download = downloadPublicImage(resolveHostWithDns);

async function supplierPhoto(source: string, applicationUrl: string): Promise<Uint8Array | null> {
  const key = storedPhotoKey(source, applicationUrl);

  if (key !== null) {
    return fileStorage.get(key);
  }

  const url = publicPhotoUrl(source);

  if (url === null) {
    return null;
  }

  const response = await download(url);
  return response.status === 200 ? response.bytes : null;
}

/**
 * Whether the photo is one of the supplier's. A supplier photo that cannot be read is skipped: the
 * reseller must not be stuck because the supplier's site is down.
 */
async function isSupplierPhoto(
  photo: Uint8Array,
  source: string,
  applicationUrl: string,
): Promise<boolean> {
  try {
    const reference = await supplierPhoto(source, applicationUrl);

    if (reference === null) {
      logger.warn("own_cover.supplier_photo_unavailable", { host: URL.parse(source)?.hostname });
      return false;
    }

    return (await photoDifference(reference, photo)) < COVER_TOO_SIMILAR_BELOW;
  } catch (error) {
    logger.warn("own_cover.supplier_photo_unreadable", {
      host: URL.parse(source)?.hostname,
      reason: error instanceof Error ? error.message : "unknown",
    });
    return false;
  }
}

/**
 * Refuses a photo equal or nearly equal to one the supplier has on the product.
 *
 * @throws AppError (validation) when it is.
 */
export async function assertUnlikeSupplierPhotos(
  photo: Uint8Array,
  supplierImageUrls: readonly string[],
  applicationUrl: string,
): Promise<void> {
  for (let start = 0; start < supplierImageUrls.length; start += BATCH_SIZE) {
    const batch = supplierImageUrls.slice(start, start + BATCH_SIZE);
    const repeats = await Promise.all(
      batch.map((source) => isSupplierPhoto(photo, source, applicationUrl)),
    );

    if (repeats.includes(true)) {
      throw validationError(
        "Essa foto é igual à do fornecedor. Escolha outra foto do produto ou use a capa da IA.",
      );
    }
  }
}
