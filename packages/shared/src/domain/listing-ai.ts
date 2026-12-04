/** Rewrites the supplier description (DeepSeek). */
export const LISTING_AI_DESCRIPTION_MODEL = "deepseek-flash";
/** Recreates a supplier photo from a new angle (OpenAI image edits). */
export const LISTING_AI_IMAGE_MODEL = "gpt-image-2.6-flare";
/** The run the publish screen starts by itself; it never counts as one of the three attempts. */
export const LISTING_AI_AUTOMATIC_ATTEMPT = 0;

/** Public address of a finished AI photo; marketplaces download it from here when publishing. */
export function listingAiPhotoUrl(appUrl: string, draftId: string): string {
  return new URL(`/api/publicacao/fotos-ia/${draftId}`, appUrl).toString();
}
