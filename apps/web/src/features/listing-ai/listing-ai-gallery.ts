import { validationError } from "@sellbridge/shared/errors";

/** Public path of a finished AI photo; marketplaces download it from here when publishing. */
export function aiPhotoUrl(appUrl: string, draftId: string): string {
  return new URL(`/api/publicacao/fotos-ia/${draftId}`, appUrl).toString();
}

export interface ChosenAiPhoto {
  position: number;
  draftId: string;
}

/**
 * The supplier's gallery with each chosen AI photo in the place of the photo it recreates.
 *
 * @throws AppError (validation) when a photo is chosen twice for one place or for a place the
 * supplier gallery does not have.
 */
export function galleryWithAiPhotos(
  supplierImages: readonly string[],
  chosen: readonly ChosenAiPhoto[],
  appUrl: string,
): string[] {
  const byPosition = new Map(chosen.map((photo) => [photo.position, photo.draftId]));

  if (byPosition.size !== chosen.length) {
    throw validationError("Escolha só uma foto da IA para cada lugar da galeria.");
  }

  if (chosen.some(({ position }) => position >= supplierImages.length)) {
    throw validationError(
      "Uma das fotos da IA não corresponde mais a uma foto do produto. Recarregue a página.",
    );
  }

  return supplierImages.map((image, position) => {
    const draftId = byPosition.get(position);
    return draftId === undefined ? image : aiPhotoUrl(appUrl, draftId);
  });
}
