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
import { type AiTitleRefusal, aiTitleRefusal } from "@sellbridge/shared/listing-ai-title";
import { logger } from "@sellbridge/shared/logger";
import { LISTING_TITLE_MAX_LENGTH, LISTING_TITLE_MIN_LENGTH } from "@sellbridge/shared/schemas";
import {
  type createListingAiProvider,
  type ListingAiUsage,
  sumUsage,
  type TitleRequest,
} from "../lib/listing-ai-provider.ts";

/** A title draft names the product itself (0) or the colour/size group it goes out in (1). */
export const PRODUCT_TITLE_POSITION = 0;
export const GROUP_TITLE_POSITION = 1;

const TITLE_APPROACHES = [
  "Start with the product type, then the brand and model, then the main specification.",
  "Start with the product type and its material or use, then the brand, model and measures.",
  "Start with the product type, then the most specific detail buyers look for, then the brand.",
] as const;

/**
 * What the second request of an attempt is told after the first title was refused. Three refused
 * attempts hold the publication for good, and most refusals in production were the same words as
 * another reseller's title in another order, which the model did not count as a repeat.
 */
const REFUSAL_HINTS: Record<AiTitleRefusal, string> = {
  length: `Your previous title had the wrong length: use between ${LISTING_TITLE_MIN_LENGTH} and ${LISTING_TITLE_MAX_LENGTH} characters.`,
  same_as_supplier:
    "Your previous title used the same words as the supplied title in another order, which counts as the same title: replace at least one word with a synonym.",
  same_as_other_reseller:
    "Your previous title used the same words as a title in avoidTitles in another order, which counts as the same title: replace at least one word with a synonym or add a connecting word such as para, com or de.",
  number_changed: "Your previous title changed a number: keep every number exactly as written.",
  brand_missing: "Your previous title dropped the brand: keep the brand exactly as given.",
  main_word_missing:
    "Your previous title dropped the product type: keep the first product word of the supplied title.",
  gender_changed:
    "Your previous title changed the gender words: keep masculino, feminino, infantil, unissex, menino or menina exactly as in the supplied title, and add none.",
  forbidden_word: "Your previous title had a forbidden promise word: remove it.",
  contact: "Your previous title had contact details: remove them.",
  symbol: "Your previous title had an emoji or a symbol: use only letters, numbers and spaces.",
};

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
  const request: TitleRequest = {
    sourceTitle,
    brand,
    grouped: draft.photoPosition === GROUP_TITLE_POSITION,
    avoidTitles: otherTitles,
    approach: titleApproachFor(textAttempt),
  };
  const first = await provider.title(request);

  if (first.value === null) {
    return { kind: "failed", reason: "generation_failed", usage: first.usage };
  }

  const firstRefusal = aiTitleRefusal({ title: first.value, sourceTitle, brand, otherTitles });

  if (firstRefusal === null) {
    return { kind: "ready", result: { ...first.usage, title: first.value } };
  }

  logger.info("listing_ai.title_refused", { draftId: draft.id, refusal: firstRefusal });
  return correctTitle(provider, draft, {
    request,
    refusedTitle: first.value,
    refusal: firstRefusal,
    usage: first.usage,
  });
}

interface RefusedTitle {
  readonly request: TitleRequest;
  readonly refusedTitle: string;
  readonly refusal: AiTitleRefusal;
  readonly usage: ListingAiUsage | null;
}

/** Carries already billed usage so the worker can still classify the provider's original error. */
export class TitleCorrectionError extends Error {
  readonly usage: ListingAiUsage | null;

  constructor(cause: unknown, usage: ListingAiUsage | null) {
    super("Listing title correction failed", { cause });
    this.usage = usage;
  }
}

/** One corrected request inside the same attempt. */
async function correctTitle(
  provider: Provider,
  draft: DraftJob,
  refused: RefusedTitle,
): Promise<TitleOutcome> {
  const { request, refusedTitle, refusal } = refused;
  const second = await provider
    .title({
      ...request,
      avoidTitles: [...request.avoidTitles, refusedTitle],
      approach: `${request.approach} ${REFUSAL_HINTS[refusal]}`,
    })
    .catch((cause: unknown) => {
      throw new TitleCorrectionError(cause, refused.usage);
    });
  const usage = sumUsage(refused.usage, second.usage);

  if (second.value === null) {
    return { kind: "failed", reason: "generation_failed", usage };
  }

  const secondRefusal = aiTitleRefusal({
    title: second.value,
    sourceTitle: request.sourceTitle,
    brand: request.brand,
    otherTitles: request.avoidTitles,
  });

  if (secondRefusal !== null) {
    logger.info("listing_ai.title_refused", {
      draftId: draft.id,
      refusal: secondRefusal,
      corrected: true,
    });
    return { kind: "failed", reason: "unsupported_claims", usage };
  }

  return { kind: "ready", result: { ...usage, title: second.value } };
}
