import { putOwnCoverOnListing } from "@sellbridge/database/repositories";
import { validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { fileStorage } from "@/lib/server/storage";
import { isOwnCoverOfProduct, ownCoverPublicPath, ownCoverStorageKey } from "./own-cover-key";

const SEND_AGAIN = "Não encontramos a sua foto. Envie a foto de novo.";

/**
 * The public link of a cover the reseller sent for this product.
 *
 * @throws AppError (validation) when it is another product's, or not in this reseller's folder.
 */
export async function ownCoverLink(
  tenantId: string,
  productId: string,
  fileName: string,
): Promise<string> {
  const path = { tenantId, fileName };
  const isStored =
    isOwnCoverOfProduct(fileName, productId) &&
    (await fileStorage.get(ownCoverStorageKey(path))) !== null;

  if (!isStored) {
    throw validationError(SEND_AGAIN);
  }

  return new URL(ownCoverPublicPath(path), environment.APP_URL).toString();
}

/** Gives a listing that stopped at "Esperando a capa" the reseller's own photo. */
export async function putOwnCoverForTenant(
  tenantId: string,
  input: { listingId: string; productId: string; fileName: string },
): Promise<void> {
  const coverUrl = await ownCoverLink(tenantId, input.productId, input.fileName);
  await putOwnCoverOnListing(database, tenantId, {
    listingId: input.listingId,
    productId: input.productId,
    coverUrl,
  });
  logger.info("own_cover.put_on_listing", { tenantId, listingId: input.listingId });
}
