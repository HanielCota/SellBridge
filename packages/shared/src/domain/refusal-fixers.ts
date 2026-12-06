import { z } from "zod";

/**
 * Who has to act on a marketplace refusal, stored with the failed publication
 * (`listing_targets.error_fixed_by`): the supplier's product data, or the listing's title the
 * reseller writes. Any other refusal (support, the store, a passing failure) stores nothing.
 */
export const REFUSAL_FIXERS = ["supplier", "title"] as const;

export type RefusalFixer = (typeof REFUSAL_FIXERS)[number];

export const refusalFixerSchema = z.enum(REFUSAL_FIXERS);

/** The stored value as a fixer; null for no value or one this version does not know. */
export function readRefusalFixer(value: string | null | undefined): RefusalFixer | null {
  const parsed = refusalFixerSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
