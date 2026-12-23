/** Rewrites the supplier description (DeepSeek). */
export const LISTING_AI_DESCRIPTION_MODEL = "deepseek-flash";
/** Recreates a supplier photo from a new angle (OpenAI image edits). */
export const LISTING_AI_IMAGE_MODEL = "gpt-image-2.6-flare";
/** The run the publish screen starts by itself; it never counts as one of the three attempts. */
export const LISTING_AI_AUTOMATIC_ATTEMPT = 0;

/** Public address of a finished AI photo; marketplaces download it from here when publishing. */
export function listingAiPhotoUrl(appUrl: string, draftId: string): string {
  return new URL(`/api/publicacao/fotos-ia/${draftId}`, appUrl).toString();
}

/**
 * Below this difference (0 = same picture, 1 = opposite) a cover still repeats the supplier's
 * photo. Measured on 04/12/2026 on test photos: the same photo re-saved or resized scored up to
 * 0.03, one turned 10 degrees about 0.05; recalibrate from the `listing_ai.photo_similarity` logs.
 */
export const COVER_TOO_SIMILAR_BELOW = 0.05;

/** Failures only the team can end (credit, keys) or that pass by themselves (rate limit). */
const FAILURES_THE_COVER_WAITS_OUT: ReadonlySet<string> = new Set([
  "out_of_credit",
  "not_configured",
  "rate_limited",
]);
/** Time between two automatic cover tries of one product while its publication waits. */
export const PUBLISH_COVER_RETRY_AFTER_IN_MS = 30 * 60 * 1000;
/** AI failures of the cover itself (bad photo, generation refused) before the publication stops. */
export const PUBLISH_COVER_FAILURES_BEFORE_GIVING_UP = 3;

export interface CoverFailure {
  readonly reason: string | null;
  readonly failedAt: Date;
  /** Whether the run spent AI credit before it failed; leaving it out means it did not. */
  readonly wasPaid?: boolean;
}

export type PublishCoverStep = "try_now" | "wait" | "give_up";

/**
 * A run that paid for a photo counts whatever stopped it afterwards: a rate limit that only hits
 * the product check would otherwise buy a new photo every half hour, forever.
 */
function isFailureOfThePhoto({ reason, wasPaid = false }: CoverFailure): boolean {
  if (reason === null || wasPaid) {
    return true;
  }

  return !FAILURES_THE_COVER_WAITS_OUT.has(reason);
}

/**
 * What a publication still waiting for its AI cover does next (decision of 07/12/2026: hold the
 * listing until the cover exists, retrying by itself). A lack of credit, a missing key or a rate
 * limit is waited out for as long as it lasts; the AI failing on the photo itself, or after it was
 * paid, gives up after {@link PUBLISH_COVER_FAILURES_BEFORE_GIVING_UP} tries.
 *
 * @param failures - The failed automatic cover runs of this reseller and product.
 */
export function nextPublishCoverStep(
  failures: readonly CoverFailure[],
  now: Date,
): PublishCoverStep {
  const photoFailures = failures.filter(isFailureOfThePhoto);

  if (photoFailures.length >= PUBLISH_COVER_FAILURES_BEFORE_GIVING_UP) {
    return "give_up";
  }

  if (failures.length === 0) {
    return "try_now";
  }

  const latestFailureInMs = Math.max(...failures.map(({ failedAt }) => failedAt.getTime()));

  if (now.getTime() - latestFailureInMs < PUBLISH_COVER_RETRY_AFTER_IN_MS) {
    return "wait";
  }

  return "try_now";
}

function newestFailure(failures: readonly CoverFailure[]): CoverFailure | undefined {
  return failures.toSorted(
    (first, second) => second.failedAt.getTime() - first.failedAt.getTime(),
  )[0];
}

/** The failure a waiting publication reports: the newest one, so the team sees what holds it. */
export function latestCoverFailure(failures: readonly CoverFailure[]): string | null {
  return newestFailure(failures)?.reason ?? null;
}

/**
 * Shown to the reseller while the publication waits for its cover; it says nothing about the
 * AI credit, which only the team hears about (decision of 07/12/2026). The web reads it to tell a
 * listing waiting for its cover apart from one still going out.
 */
export const AI_COVER_WAITING_REASON =
  "Estamos fazendo a foto da capa deste anúncio. Ele vai ao ar sozinho assim que ela ficar pronta.";

/** Failures only the team can end: the AI account has no credit or no key. */
const FAILURES_WITHOUT_CREDIT: ReadonlySet<string> = new Set(["out_of_credit", "not_configured"]);

/** Whether the AI failed for lack of credit or key, which no retry of the photo fixes. */
export function isFailureWithoutCredit(reason: string | null): boolean {
  return reason !== null && FAILURES_WITHOUT_CREDIT.has(reason);
}

/** Time between two automatic cover tries while the AI has no credit (decision of 22/12/2026). */
export const PUBLISH_COVER_RETRY_WITHOUT_CREDIT_AFTER_IN_MS = 60 * 60 * 1000;
/**
 * Automatic cover tries a publication makes while the AI has no credit (one each
 * {@link PUBLISH_COVER_RETRY_WITHOUT_CREDIT_AFTER_IN_MS}, so about 2 hours) before it stops and
 * waits for the reseller (decision of 22/12/2026).
 */
export const PUBLISH_COVER_TRIES_WITHOUT_CREDIT = 3;

/**
 * What a publication waiting for its automatic cover does next: {@link nextPublishCoverStep},
 * except that a lack of credit or key is tried again only after
 * {@link PUBLISH_COVER_RETRY_WITHOUT_CREDIT_AFTER_IN_MS} and stops it after
 * {@link PUBLISH_COVER_TRIES_WITHOUT_CREDIT} tries instead of holding it forever. A rate limit is
 * still waited out.
 *
 * @param failures - The failed automatic cover runs of this reseller and product since the last
 * "Gerar com a IA".
 */
export function nextAutomaticCoverStep(
  failures: readonly CoverFailure[],
  now: Date,
): PublishCoverStep {
  const withoutCredit = failures.filter(({ reason }) => isFailureWithoutCredit(reason));

  if (withoutCredit.length >= PUBLISH_COVER_TRIES_WITHOUT_CREDIT) {
    return "give_up";
  }

  const step = nextPublishCoverStep(failures, now);
  const newest = newestFailure(failures);

  if (step !== "try_now" || newest === undefined || !isFailureWithoutCredit(newest.reason)) {
    return step;
  }

  const waitedInMs = now.getTime() - newest.failedAt.getTime();
  return waitedInMs < PUBLISH_COVER_RETRY_WITHOUT_CREDIT_AFTER_IN_MS ? "wait" : "try_now";
}

/**
 * Shown to the reseller when the automatic cover stopped: the publication does not go out and
 * nothing retries by itself until she asks again. It says nothing about the AI credit (decision
 * of 07/12/2026). The web reads it to show "Esperando a capa" with "Gerar com a IA".
 */
export const COVER_CHOICE_NEEDED_REASON =
  "A capa feita pela IA não ficou pronta, por isso o anúncio não foi ao ar. Toque em Gerar com a IA para tentar de novo.";

/** Whether a store's refusal is the stopped automatic cover, which the reseller restarts. */
export function isCoverChoiceNeeded(errorReason: string | null): boolean {
  return errorReason === COVER_CHOICE_NEEDED_REASON;
}
