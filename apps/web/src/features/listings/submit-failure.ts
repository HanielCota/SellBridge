import { parseBrlToCents } from "@sellbridge/shared/money";
import { type ListingFormValues } from "./listing-form-schema";

/** Why "Publicar" was refused, with the listing it was refused for. */
export interface SubmitFailure {
  readonly message: string;
  readonly values: ListingFormValues;
}

/** What she can change to fix a refusal, besides the price; the AI cover arrives by itself. */
const FIELDS_SHE_FIXES = [
  "title",
  "description",
  "storeConnectionIds",
  "ownCoverFile",
  "shopeeAnswers",
] as const;

/** The refusal to show: gone once she changed the listing it was about. */
export function failureToShow(
  failure: SubmitFailure | null,
  current: ListingFormValues,
): string | null {
  if (failure === null) {
    return null;
  }
  // Leaving the field rewrites "50" as "50,00": the same price, so the refusal still stands.
  const isSamePrice = parseBrlToCents(failure.values.price) === parseBrlToCents(current.price);
  const isUnchanged =
    isSamePrice && FIELDS_SHE_FIXES.every((name) => failure.values[name] === current[name]);
  return isUnchanged ? failure.message : null;
}
