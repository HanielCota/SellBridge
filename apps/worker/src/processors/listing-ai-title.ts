import type { Database } from "@sellbridge/database";
import {
  findListingAiDraftJob,
  findListingFamilyName,
  type ListingAiDraftFailure,
  type ListingAiDraftResult,
  type ListingAiDraftUsage,
  listAcceptedAiTitles,
  listOtherResellersTitles,
  listOwnAiTitles,
} from "@sellbridge/database/repositories";
import {
  type AiTitleRefusal,
  aiTitleRefusal,
  fewestChangedWords,
  fitAiTitle,
  requiredTitleWords,
} from "@sellbridge/shared/listing-ai-title";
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
const REFUSAL_HINTS: Record<AiTitleRefusal | "too_similar", string> = {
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
  too_similar:
    "Your previous titles changed only one word compared with a title in avoidTitles: change at least two words compared with every one of them.",
};

/**
 * Words a new title should change against each recent title of other resellers (21/12/2026: the
 * client was promised a different title per reseller). A title changing fewer is still used when
 * no other passes, because it is never the same as another one: holding the publication is worse.
 */
export const WANTED_CHANGED_WORDS = 2;
/** Other resellers' titles compared word by word with the new one, newest first. */
const COMPARED_RECENT_TITLES = 20;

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
 * search words kept, nothing promised, and unlike the supplier's and the recent titles of others.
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
  const [otherResellers, accepted, ownEarlier] = await Promise.all([
    listOtherResellersTitles(database, scope),
    listAcceptedAiTitles(database, draft.supplierProductId),
    listOwnAiTitles(database, {
      ...scope,
      photoPosition: draft.photoPosition,
      familyId: draft.familyId,
    }),
  ]);
  const brand = draft.productAttributes["BRAND"] ?? null;
  // A rewrite she asked for must not come back as one of her earlier AI titles either.
  const pool: TitlePool = {
    sourceTitle,
    brand,
    takenTitles: [...new Set([...otherResellers, ...accepted, ...ownEarlier])],
    recentTitles: otherResellers.slice(0, COMPARED_RECENT_TITLES),
  };
  const request: TitleRequest = {
    sourceTitle,
    brand,
    grouped: draft.photoPosition === GROUP_TITLE_POSITION,
    avoidTitles: pool.takenTitles,
    requiredWords: requiredTitleWords(sourceTitle, brand),
    sourceDescription: draft.productDescription,
    approach: titleApproachFor(textAttempt),
  };
  const first = await provider.titles(request);

  if (first.value.length === 0) {
    return { kind: "failed", reason: "generation_failed", usage: first.usage };
  }

  const firstPick = pickTitle(first.value, pool);

  if (firstPick.best !== null && firstPick.best.changedWords >= WANTED_CHANGED_WORDS) {
    return { kind: "ready", result: { ...first.usage, title: firstPick.best.title } };
  }

  logger.info("listing_ai.title_refused", { draftId: draft.id, refusal: firstPick.hint });
  return correctTitle(provider, draft, {
    request,
    pool,
    refusedTitles: first.value,
    firstPick,
    usage: first.usage,
  });
}

interface TitlePool {
  readonly sourceTitle: string;
  readonly brand: string | null;
  /** Not to be repeated word for word: the newest listings, accepted AI titles and her own. */
  readonly takenTitles: readonly string[];
  readonly recentTitles: readonly string[];
}

interface PickedTitle {
  readonly title: string;
  readonly changedWords: number;
}

interface TitlePick {
  /** The passing title that changed the most words against the recent titles. */
  readonly best: PickedTitle | null;
  /** What the AI is told when it has to try again. */
  readonly hint: AiTitleRefusal | "too_similar";
}

function moreDifferent(first: PickedTitle | null, second: PickedTitle | null): PickedTitle | null {
  if (first === null) {
    return second;
  }

  if (second === null || second.changedWords <= first.changedWords) {
    return first;
  }

  return second;
}

/**
 * Keeps the titles that pass {@link aiTitleRefusal} (a too long one is cut at a whole word
 * first) and picks the one most different from the recent titles of other resellers.
 */
export function pickTitle(options: readonly string[], pool: TitlePool): TitlePick {
  let best: PickedTitle | null = null;
  let firstRefusal: AiTitleRefusal | null = null;

  for (const option of options) {
    const title = fitAiTitle(option);
    const refusal = aiTitleRefusal({ ...pool, title, otherTitles: pool.takenTitles });

    if (refusal !== null) {
      // The cut itself may drop a number or the brand: the AI has to hear that the title was too long.
      firstRefusal ??= option.length > LISTING_TITLE_MAX_LENGTH ? "length" : refusal;
      continue;
    }

    best = moreDifferent(best, {
      title,
      changedWords: fewestChangedWords(title, pool.recentTitles),
    });
  }

  return { best, hint: best === null && firstRefusal !== null ? firstRefusal : "too_similar" };
}

interface RefusedTitles {
  readonly request: TitleRequest;
  readonly pool: TitlePool;
  readonly refusedTitles: readonly string[];
  readonly firstPick: TitlePick;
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

/**
 * Asks for other titles, telling the AI what was wrong. A failed request only fails the attempt
 * when the first one left no usable title.
 */
async function requestCorrection(provider: Provider, draft: DraftJob, refused: RefusedTitles) {
  const { request, refusedTitles, firstPick, usage } = refused;

  try {
    return await provider.titles({
      ...request,
      avoidTitles: [...request.avoidTitles, ...refusedTitles],
      approach: `${request.approach} ${REFUSAL_HINTS[firstPick.hint]}`,
    });
  } catch (cause) {
    if (firstPick.best === null) {
      throw new TitleCorrectionError(cause, usage);
    }

    logger.warn("listing_ai.title_correction_failed", {
      draftId: draft.id,
      reason: cause instanceof Error ? cause.message : "unknown",
    });
    return { value: [], usage: null };
  }
}

/**
 * One corrected request inside the same attempt. Afterwards the most different passing title of
 * both requests is used, even one that changed fewer than {@link WANTED_CHANGED_WORDS} words.
 */
async function correctTitle(
  provider: Provider,
  draft: DraftJob,
  refused: RefusedTitles,
): Promise<TitleOutcome> {
  const { pool, firstPick } = refused;
  const second = await requestCorrection(provider, draft, refused);
  const usage = sumUsage(refused.usage, second.usage);
  const best = moreDifferent(firstPick.best, pickTitle(second.value, pool).best);

  if (best === null) {
    logger.info("listing_ai.title_refused", { draftId: draft.id, corrected: true });
    return { kind: "failed", reason: "unsupported_claims", usage };
  }

  return { kind: "ready", result: { ...usage, title: best.title } };
}
