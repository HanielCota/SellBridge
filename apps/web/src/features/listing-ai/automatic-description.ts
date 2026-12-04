import { LISTING_AI_AUTOMATIC_ATTEMPT } from "@sellbridge/shared/listing-ai";
import type { ListingAiSlot, ListingAiVersion } from "./draft-summary";

/**
 * The automatic AI description to put in the field, once: only while the field still holds the
 * supplier's text, so a text the reseller typed or picked is never replaced.
 */
export function automaticDescriptionToUse(
  slot: ListingAiSlot,
  field: { current: string; supplier: string },
): string | null {
  const automatic = slot.versions.find(({ attempt }) => attempt === LISTING_AI_AUTOMATIC_ATTEMPT);

  if (automatic === undefined || field.current !== field.supplier) {
    return null;
  }

  return automatic.description;
}

export type DescriptionInUse =
  { source: "supplier" } | { source: "ai"; version: ListingAiVersion } | { source: "edited" };

/** Where the text in the description field came from, so the screen can say it. */
export function descriptionInUse(
  slot: ListingAiSlot,
  field: { current: string; supplier: string },
): DescriptionInUse {
  const version = slot.versions.find(({ description }) => description === field.current);

  if (version !== undefined) {
    return { source: "ai", version };
  }

  return field.current === field.supplier ? { source: "supplier" } : { source: "edited" };
}
