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

/** Whether the automatic AI text may still go into the field, or that was settled for good. */
export type AutomaticDescriptionState = "waiting" | "settled";

/**
 * One look at a field for its automatic AI text: it goes in once, while the field still holds
 * the supplier's text it opened with. Once the reseller changes the field it is settled for good,
 * so restoring the supplier's text later keeps it instead of bringing the AI text back.
 */
export function automaticTextStep(
  state: AutomaticDescriptionState,
  automaticText: string | null,
  field: { current: string; supplier: string },
): { state: AutomaticDescriptionState; text: string | null } {
  if (state === "settled") {
    return { state, text: null };
  }

  if (field.current !== field.supplier) {
    return { state: "settled", text: null };
  }

  if (automaticText === null) {
    return { state: "waiting", text: null };
  }

  return { state: "settled", text: automaticText };
}

export function automaticDescriptionStep(
  state: AutomaticDescriptionState,
  slot: ListingAiSlot,
  field: { current: string; supplier: string },
): { state: AutomaticDescriptionState; text: string | null } {
  return automaticTextStep(state, automaticDescriptionToUse(slot, field), field);
}

/** The automatic AI title, once ready. */
export function automaticTitleOf(slot: ListingAiSlot): string | null {
  const automatic = slot.versions.find(({ attempt }) => attempt === LISTING_AI_AUTOMATIC_ATTEMPT);
  return automatic?.title ?? null;
}

export type DescriptionInUse =
  { source: "supplier" } | { source: "ai"; version: ListingAiVersion } | { source: "edited" };

function textInUse(
  slot: ListingAiSlot,
  field: { current: string; supplier: string },
  textOf: (version: ListingAiVersion) => string | null,
): DescriptionInUse {
  const version = slot.versions.find((candidate) => textOf(candidate) === field.current);

  if (version !== undefined) {
    return { source: "ai", version };
  }

  return field.current === field.supplier ? { source: "supplier" } : { source: "edited" };
}

/** Where the text in the description field came from, so the screen can say it. */
export function descriptionInUse(
  slot: ListingAiSlot,
  field: { current: string; supplier: string },
): DescriptionInUse {
  return textInUse(slot, field, (version) => version.description);
}

/** Where the title in the title field came from, so the screen can say it. */
export function titleInUse(
  slot: ListingAiSlot,
  field: { current: string; supplier: string },
): DescriptionInUse {
  return textInUse(slot, field, (version) => version.title);
}
