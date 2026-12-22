import { type ListingFormValues } from "./listing-form-schema";

/** Why "Publicar" was refused, with the listing it was refused for. */
export interface SubmitFailure {
  readonly message: string;
  readonly values: ListingFormValues;
}

/** What the reseller can change to fix a refusal; the AI cover arrives by itself. */
const FIELDS_SHE_FIXES = [
  "title",
  "description",
  "price",
  "storeConnectionIds",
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
  const isUnchanged = FIELDS_SHE_FIXES.every((name) => failure.values[name] === current[name]);
  return isUnchanged ? failure.message : null;
}
