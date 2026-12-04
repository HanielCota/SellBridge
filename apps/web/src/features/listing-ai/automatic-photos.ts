import { LISTING_AI_AUTOMATIC_ATTEMPT } from "@sellbridge/shared/listing-ai";
import type { ListingAiSlot } from "./draft-summary";

/** The cover is the photo the AI recreates by itself; once it has an AI version, the original is no longer offered. */
export const AUTOMATIC_PHOTO_POSITION = 0;

/** Whether the reseller may still pick the supplier's photo for this place. */
export function offersOriginalPhoto(slot: Pick<ListingAiSlot, "position" | "versions">): boolean {
  return slot.position !== AUTOMATIC_PHOTO_POSITION || slot.versions.length === 0;
}

function versionToChoose(slot: ListingAiSlot) {
  const automatic = slot.versions.find(({ attempt }) => attempt === LISTING_AI_AUTOMATIC_ATTEMPT);

  if (automatic !== undefined || offersOriginalPhoto(slot)) {
    return automatic;
  }

  return slot.versions.at(-1);
}

/**
 * The AI photos to pick for the reseller, on photos she has not picked herself on this screen: the
 * finished automatic photo, or the newest AI version of a cover that no longer offers the original.
 */
export function automaticPhotosToChoose(
  slots: readonly ListingAiSlot[],
  handledPositions: ReadonlySet<number>,
): { position: number; draftId: string }[] {
  return slots.flatMap((slot) => {
    const version = versionToChoose(slot);

    if (version === undefined || handledPositions.has(slot.position)) {
      return [];
    }

    return [{ position: slot.position, draftId: version.draftId }];
  });
}
