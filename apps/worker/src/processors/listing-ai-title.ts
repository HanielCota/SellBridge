import type { Database } from "@sellbridge/database";
import {
  findListingAiDraftJob,
  findListingFamilyName,
  type ListingAiDraftFailure,
  type ListingAiDraftResult,
  type ListingAiDraftUsage,
  listOtherResellersTitles,
  listOwnAiTitles,
} from "@sellbridge/database/repositories";
import { aiTitleRefusal } from "@sellbridge/shared/listing-ai-title";
import { logger } from "@sellbridge/shared/logger";
import type { createListingAiProvider } from "../lib/listing-ai-provider.ts";

/** A title draft names the product itself (0) or the colour/size group it goes out in (1). */
export const PRODUCT_TITLE_POSITION = 0;
export const GROUP_TITLE_POSITION = 1;

const TITLE_APPROACHES = [
  "Start with the product type, then the brand and model, then the main specification.",
  "Start with the product type and its material or use, then the brand, model and measures.",
  "Start with the product type, then the most specific detail buyers look for, then the brand.",
] as const;

type DraftJob = NonNullable<Awaited<ReturnType<typeof findListingAiDraftJob>>>;
type Provider = ReturnType<typeof createListingAiProvider>;
type TitleOutcome =
  | { kind: "ready"; result: ListingAiDraftResult }
  | { kind: "failed"; reason: ListingAiDraftFailure; usage: ListingAiDraftUsage | null };

/** Each automatic retry tries another approach, so a refused title is not written the same way again. */
export function titleApproachFor(attempt: number): string {
  return TITLE_APPROACHES[attempt % TITLE_APPROACHES.length] ?? TITLE_APPROACHES[0];
}

async function sourceTitleOf(database: Database, draft: DraftJob): Promise<string | null> {
  if (draft.photoPosition === PRODUCT_TITLE_POSITION) {
    return draft.productTitle;
  }

  if (draft.familyId === null) {
    return null;
  }

  return findListingFamilyName(database, { tenantId: draft.tenantId, familyId: draft.familyId });
}

/**
 * Writes one AI title (decision of 07/12/2026: the same as the supplier's title in other words)
 * and keeps it only when it passes {@link aiTitleRefusal}: the marketplace limits, the facts and
 * search words kept, nothing promised, and unlike the supplier's and every other reseller's title.
 */
export async function writeListingTitle(
  database: Database,
  provider: Provider,
  draft: DraftJob,
  textAttempt = draft.attempt,
): Promise<TitleOutcome> {
  const sourceTitle = (await sourceTitleOf(database, draft))?.trim() ?? "";

  if (sourceTitle === "") {
    return { kind: "failed", reason: "source_unavailable", usage: null };
  }

  const scope = { tenantId: draft.tenantId, supplierProductId: draft.supplierProductId };
  const [otherResellers, ownEarlier] = await Promise.all([
    listOtherResellersTitles(database, scope),
    listOwnAiTitles(database, {
      ...scope,
      photoPosition: draft.photoPosition,
      familyId: draft.familyId,
    }),
  ]);
  // A rewrite she asked for must not come back as one of her earlier AI titles either.
  const otherTitles = [...otherResellers, ...ownEarlier];
  const brand = draft.productAttributes["BRAND"] ?? null;
  const { value, usage } = await provider.title({
    sourceTitle,
    brand,
    grouped: draft.photoPosition === GROUP_TITLE_POSITION,
    avoidTitles: otherTitles,
    approach: titleApproachFor(textAttempt),
  });

  if (value === null) {
    return { kind: "failed", reason: "generation_failed", usage };
  }

  const refusal = aiTitleRefusal({ title: value, sourceTitle, brand, otherTitles });

  if (refusal !== null) {
    logger.info("listing_ai.title_refused", { draftId: draft.id, refusal });
    return { kind: "failed", reason: "unsupported_claims", usage };
  }

  return { kind: "ready", result: { ...usage, title: value } };
}
