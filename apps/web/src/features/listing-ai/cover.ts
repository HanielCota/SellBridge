import { LISTING_AI_AUTOMATIC_ATTEMPT } from "@sellbridge/shared/listing-ai";
import type { ListingAiSlot } from "./draft-summary";

/** The cover is the only photo the AI makes; the others go out as the supplier sent them. */
export const COVER_POSITION = 0;

/** Shopee and TikTok Shop take up to 9 photos, the most any store takes: the rest never go out. */
export const MAX_LISTING_PHOTOS = 9;

/** The cover to start with: the automatic one, else the newest the reseller asked for. */
export function coverToChoose(slot: Pick<ListingAiSlot, "versions">): string | null {
  const automatic = slot.versions.find(({ attempt }) => attempt === LISTING_AI_AUTOMATIC_ATTEMPT);
  return (automatic ?? slot.versions.at(-1))?.draftId ?? null;
}

/**
 * What the screen can say about the cover: `ready` (one is chosen), `making` (the AI is on it),
 * `late` (the AI failed and tries again after publishing), `supplier` (the AI is switched off, so
 * the supplier's photo is the one that goes out) or `no_photo` (the supplier sent none, so there is
 * no cover to make).
 */
export type CoverState = "ready" | "making" | "late" | "supplier" | "no_photo";

export function coverState({
  hasSupplierPhoto,
  slot,
  chosenDraftId,
  starting,
}: {
  readonly hasSupplierPhoto: boolean;
  readonly slot: ListingAiSlot;
  readonly chosenDraftId: string | null;
  /** The first answer about the AI drafts has not arrived yet. */
  readonly starting: boolean;
}): CoverState {
  if (!hasSupplierPhoto) {
    return "no_photo";
  }

  if (chosenDraftId !== null) {
    return "ready";
  }

  if (starting || slot.running || slot.versions.length > 0) {
    return "making";
  }

  return slot.failure === "not_configured" ? "supplier" : "late";
}
