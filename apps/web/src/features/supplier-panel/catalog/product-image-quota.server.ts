import {
  type ImageFolderDependencies,
  makeRoomInImageFolder,
} from "@/lib/server/image-folder-quota";
import { productImageFolder } from "./product-image-key";

/**
 * Room for one supplier's photos: a large catalog (500 products with two 500 KB photos) fits; an
 * account sending photos in a loop no longer does (60 uploads of 5 MB every 10 minutes did).
 */
export const MAX_SUPPLIER_IMAGE_BYTES = 500 * 1024 * 1024;
/** Tiny files would take the folder to millions of entries long before the bytes run out. */
export const MAX_SUPPLIER_IMAGE_FILES = 20_000;

export const IMAGE_SPACE_FULL_MESSAGE =
  "O espaço de fotos deste fornecedor está cheio. Fale com o suporte para liberar mais espaço.";

/**
 * Makes sure one more photo of `incomingBytes` fits the shared disk and the supplier's space.
 * When the supplier's space is full, the photos no product uses that are over a day old are
 * deleted first.
 *
 * @throws {AppError} VALIDATION when the disk is almost full, or the supplier's space is still
 * full after that.
 */
export async function makeRoomForProductImage(
  dependencies: ImageFolderDependencies,
  input: { supplierId: string; incomingBytes: number },
): Promise<void> {
  await makeRoomInImageFolder(dependencies, {
    folder: productImageFolder(input.supplierId),
    incomingBytes: input.incomingBytes,
    maxBytes: MAX_SUPPLIER_IMAGE_BYTES,
    maxFiles: MAX_SUPPLIER_IMAGE_FILES,
    fullMessage: IMAGE_SPACE_FULL_MESSAGE,
  });
}
