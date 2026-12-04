import { LISTING_AI_AUTOMATIC_ATTEMPT } from "@sellbridge/shared/listing-ai";
import type { ListingAiSlot } from "./draft-summary";

/**
 * The finished automatic photos to pick for the reseller: only on photos she has not picked or
 * changed herself on this screen, so going back to the original sticks.
 */
export function automaticPhotosToChoose(
  slots: readonly ListingAiSlot[],
  handledPositions: ReadonlySet<number>,
): { position: number; draftId: string }[] {
  return slots.flatMap(({ position, versions }) => {
    const automatic = versions.find(({ attempt }) => attempt === LISTING_AI_AUTOMATIC_ATTEMPT);

    if (automatic === undefined || handledPositions.has(position)) {
      return [];
    }

    return [{ position, draftId: automatic.draftId }];
  });
}
