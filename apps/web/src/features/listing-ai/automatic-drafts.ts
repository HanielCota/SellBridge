import type { ListingAiDraftKind } from "@sellbridge/database/repositories";
import {
  LISTING_AI_DESCRIPTION_MODEL,
  LISTING_AI_IMAGE_MODEL,
} from "@sellbridge/shared/listing-ai";

/** Supplier photos the screen recreates by itself (from the cover on); 1 = the cover only. */
export const AUTOMATIC_AI_PHOTOS = 1;

export interface AutomaticDraft {
  kind: ListingAiDraftKind;
  position: number;
  model: string;
  sourceImageUrl: string | null;
}

const TITLE_DRAFT: AutomaticDraft = {
  kind: "title",
  position: 0,
  model: LISTING_AI_DESCRIPTION_MODEL,
  sourceImageUrl: null,
};

/**
 * The free automatic runs for a product: its first photos, its title (decision of 07/12/2026)
 * and, when it has one, the description.
 */
export function automaticDraftsFor(product: {
  imageUrls: readonly string[];
  description: string;
}): AutomaticDraft[] {
  const photos = product.imageUrls
    .slice(0, AUTOMATIC_AI_PHOTOS)
    .map((sourceImageUrl, position) => ({
      kind: "photo" as const,
      position,
      model: LISTING_AI_IMAGE_MODEL,
      sourceImageUrl,
    }));

  if (product.description.trim() === "") {
    return [...photos, TITLE_DRAFT];
  }

  return [
    ...photos,
    TITLE_DRAFT,
    { kind: "description", position: 0, model: LISTING_AI_DESCRIPTION_MODEL, sourceImageUrl: null },
  ];
}
