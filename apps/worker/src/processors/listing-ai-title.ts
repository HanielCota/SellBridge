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
  type TitleReviewRequest,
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
const REFUSAL_HINTS: Record<TitleHint, string> = {
  length: `Your previous title had the wrong length: use between ${LISTING_TITLE_MIN_LENGTH} and ${LISTING_TITLE_MAX_LENGTH} characters.`,
  same_as_supplier: "Your previous title repeated the supplied title: write it another way.",
  same_as_other_reseller:
    "Your previous title repeated a title in avoidTitles: write it another way.",
  number_changed: "Your previous title changed a number: keep every number exactly as written.",
  brand_missing: "Your previous title dropped the brand: keep the brand exactly as given.",
  main_word_missing:
    "Your previous title dropped the product type: keep the first product word of the supplied title.",
  gender_changed:
    "Your previous title changed the gender words: keep masculino, feminino, infantil, unissex, menino or menina exactly as in the supplied title, and add none.",
  color_changed:
    "Your previous title changed or dropped the colour: keep the colours of the supplied title and add no other.",
  forbidden_word: "Your previous title had a forbidden promise word: remove it.",
  contact: "Your previous title had contact details: remove them.",
  symbol: "Your previous title had an emoji or a symbol: use only letters, numbers and spaces.",
  too_similar:
    "Your previous titles changed only one word compared with a title in avoidTitles: change at least two words compared with every one of them.",
  unnatural:
    "Your previous titles did not read as correct, natural Portuguese: write complete product names a Brazilian shop would print.",
  unsupported:
    "Your previous titles stated something the supplier did not: use only the supplied product, colour, material and features, and add none.",
};

/**
 * Words a new title should change against each recent title of other resellers (21/12/2026: the
 * client was promised a different title per reseller). A title changing fewer is still used when
 * no other passes, because it is never the same as another one: holding the publication is worse.
 */
export const WANTED_CHANGED_WORDS = 2;
/** From this review score (0 to 10) a title reads as one a Brazilian shop would print. */
const NATURAL_TITLE_SCORE = 7;
/** Other resellers' titles compared word by word with the new one, newest first. */
const COMPARED_RECENT_TITLES = 20;

type TitleHint = AiTitleRefusal | "too_similar" | "unnatural" | "unsupported";
type DraftJob = NonNullable<Awaited<ReturnType<typeof findListingAiDraftJob>>>;
type Provider = ReturnType<typeof createListingAiProvider>;
type TitleOutcome =
  | { kind: "ready"; result: ListingAiDraftResult }
  | { kind: "failed"; reason: ListingAiDraftFailure; usage: ListingAiDraftUsage | null };

/** Each automatic retry tries another approach, so a refused title is not written the same way again. */
export function titleApproachFor(attempt: number): string {
  return TITLE_APPROACHES[attempt % TITLE_APPROACHES.length] ?? TITLE_APPROACHES[0];
}

const COLOR_ATTRIBUTES: ReadonlySet<string> = new Set(["COLOR", "MAIN_COLOR"]);
const MATERIAL_ATTRIBUTE = /MATERIAL/;
const MAX_SHEET_FACTS = 5;
const MAX_SHEET_FACT_LENGTH = 40;

/**
 * Colour and material from the product sheet. A value with a number stays out, since a title may
 * not have a number the supplier's title lacks; a group's title names no colour.
 */
function sheetFactsOf(draft: DraftJob): string[] {
  const grouped = draft.photoPosition === GROUP_TITLE_POSITION;
  const values = Object.entries(draft.productAttributes)
    .filter(([id]) => MATERIAL_ATTRIBUTE.test(id) || (COLOR_ATTRIBUTES.has(id) && !grouped))
    .map(([, value]) => value.trim())
    .filter((value) => value !== "" && value.length <= MAX_SHEET_FACT_LENGTH && !/\d/u.test(value));
  return [...new Set(values)].slice(0, MAX_SHEET_FACTS);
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
  const sheetFacts = sheetFactsOf(draft);
  // A rewrite she asked for must not come back as one of her earlier AI titles either.
  const pool: TitlePool = {
    sourceTitle,
    brand,
    sheetFacts,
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
    sheetFacts,
    approach: titleApproachFor(textAttempt),
  };
  const first = await askTitles(provider, draft, { request, pool });

  if (first.titles.length === 0) {
    return { kind: "failed", reason: "generation_failed", usage: first.usage };
  }

  if (first.best !== null && isGoodTitle(first.best)) {
    return { kind: "ready", result: { ...first.usage, title: first.best.title } };
  }

  logger.info("listing_ai.title_refused", { draftId: draft.id, refusal: first.hint });
  return correctTitle(provider, draft, { request, pool, first });
}

interface TitlePool {
  readonly sourceTitle: string;
  readonly brand: string | null;
  readonly sheetFacts: readonly string[];
  /** Never to be repeated: the newest listings, accepted AI titles and her own. */
  readonly takenTitles: readonly string[];
  readonly recentTitles: readonly string[];
}

interface RankedTitle {
  readonly title: string;
  readonly changedWords: number;
  /** How natural it reads, 0 to 10. */
  readonly score: number;
}

interface TitleAnswer {
  readonly titles: readonly string[];
  readonly best: RankedTitle | null;
  /** What the AI is told when it has to try again. */
  readonly hint: TitleHint;
  readonly usage: ListingAiUsage | null;
}

interface TitleQuestion {
  readonly request: TitleRequest;
  readonly pool: TitlePool;
}

function isNatural({ score }: RankedTitle): boolean {
  return score >= NATURAL_TITLE_SCORE;
}

function isGoodTitle(title: RankedTitle): boolean {
  return isNatural(title) && title.changedWords >= WANTED_CHANGED_WORDS;
}

/**
 * Natural titles first. Among them, one different enough from the other resellers', then the
 * best written. When none reads well the best written still goes: every title compared here was
 * already checked against the supplier's facts, and the wording alone never holds a publication.
 */
function compareTitles(first: RankedTitle, second: RankedTitle): number {
  if (isNatural(first) !== isNatural(second)) {
    return isNatural(first) ? -1 : 1;
  }

  const differentEnough = ({ changedWords }: RankedTitle) =>
    Math.min(changedWords, WANTED_CHANGED_WORDS);
  const byDifference = isNatural(first) ? differentEnough(second) - differentEnough(first) : 0;
  const byScore = second.score - first.score;

  if (byDifference !== 0 || byScore !== 0) {
    return byDifference === 0 ? byScore : byDifference;
  }

  return second.changedWords === first.changedWords ? 0 : second.changedWords - first.changedWords;
}

/** The titles that pass {@link aiTitleRefusal}, a too long one cut at a whole word first. */
function allowedTitles(options: readonly string[], pool: TitlePool) {
  const allowed = new Set<string>();
  let firstRefusal: AiTitleRefusal | null = null;

  for (const option of options) {
    const title = fitAiTitle(option);
    const refusal = aiTitleRefusal({ ...pool, title, otherTitles: pool.takenTitles });

    if (refusal === null) {
      allowed.add(title);
      continue;
    }

    // The cut itself may drop a number or the brand: the AI has to hear that the title was too long.
    firstRefusal ??= option.length > LISTING_TITLE_MAX_LENGTH ? "length" : refusal;
  }

  return { allowed: [...allowed], firstRefusal };
}

/** Failed scores leave the titles unranked: the wording only ranks, so it never costs the attempt. */
async function wordingScores(provider: Provider, draft: DraftJob, review: TitleReviewRequest) {
  try {
    return await provider.scoreTitleWording(review);
  } catch (cause) {
    logger.warn("listing_ai.title_scores_failed", {
      draftId: draft.id,
      reason: cause instanceof Error ? cause.message : "unknown",
    });
    return { value: null, usage: null };
  }
}

/**
 * One request for titles, checked by our rules and then by the AI: what the supplier did not
 * state is refused, never ranked, and the wording orders what is left.
 */
async function askTitles(
  provider: Provider,
  draft: DraftJob,
  { request, pool }: TitleQuestion,
): Promise<TitleAnswer> {
  const written = await provider.titles(request);
  const { allowed, firstRefusal } = allowedTitles(written.value, pool);

  if (allowed.length === 0) {
    const hint = firstRefusal ?? "too_similar";
    return { titles: written.value, best: null, hint, usage: written.usage };
  }

  const review: TitleReviewRequest = { ...request, titles: allowed };
  const [facts, wording] = await Promise.all([
    provider.checkTitleFacts(review),
    wordingScores(provider, draft, review),
  ]);
  const usage = sumUsage(written.usage, sumUsage(facts.usage, wording.usage));
  const [best] = facts.value
    .map((title) => ({
      title,
      changedWords: fewestChangedWords(title, pool.recentTitles),
      score: wording.value === null ? NATURAL_TITLE_SCORE : (wording.value.get(title) ?? 0),
    }))
    .toSorted(compareTitles);

  if (best === undefined) {
    return { titles: written.value, best: null, hint: "unsupported", usage };
  }

  return {
    titles: written.value,
    best,
    hint: isNatural(best) ? "too_similar" : "unnatural",
    usage,
  };
}

/** Carries already billed usage so the worker can still classify the provider's original error. */
export class TitleCorrectionError extends Error {
  readonly usage: ListingAiUsage | null;

  constructor(cause: unknown, usage: ListingAiUsage | null) {
    super("Listing title correction failed", { cause });
    this.usage = usage;
  }
}

interface RefusedAnswer extends TitleQuestion {
  readonly first: TitleAnswer;
}

/**
 * Asks for other titles, telling the AI what was wrong. A failed request only fails the attempt
 * when the first one left no usable title.
 */
async function requestCorrection(
  provider: Provider,
  draft: DraftJob,
  { request, pool, first }: RefusedAnswer,
): Promise<Pick<TitleAnswer, "best" | "usage">> {
  const corrected: TitleRequest = {
    ...request,
    avoidTitles: [...request.avoidTitles, ...first.titles],
    approach: `${request.approach} ${REFUSAL_HINTS[first.hint]}`,
  };

  try {
    return await askTitles(provider, draft, { request: corrected, pool });
  } catch (cause) {
    if (first.best === null) {
      throw new TitleCorrectionError(cause, first.usage);
    }

    logger.warn("listing_ai.title_correction_failed", {
      draftId: draft.id,
      reason: cause instanceof Error ? cause.message : "unknown",
    });
    return { best: null, usage: null };
  }
}

/** One corrected request inside the same attempt; then the best title of both requests is used. */
async function correctTitle(
  provider: Provider,
  draft: DraftJob,
  refused: RefusedAnswer,
): Promise<TitleOutcome> {
  const { first } = refused;
  const second = await requestCorrection(provider, draft, refused);
  const usage = sumUsage(first.usage, second.usage);
  const [best] = [first.best, second.best]
    .filter((title) => title !== null)
    .toSorted(compareTitles);

  if (best === undefined) {
    logger.info("listing_ai.title_refused", { draftId: draft.id, corrected: true });
    return { kind: "failed", reason: "unsupported_claims", usage };
  }

  if (!isNatural(best)) {
    logger.info("listing_ai.title_below_quality", {
      draftId: draft.id,
      score: best.score,
    });
  }

  return { kind: "ready", result: { ...usage, title: best.title } };
}
