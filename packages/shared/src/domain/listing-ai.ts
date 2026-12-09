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
}

export type PublishCoverStep = "try_now" | "wait" | "give_up";

function isFailureOfThePhoto(reason: string | null): boolean {
  if (reason === null) {
    return true;
  }

  if (FAILURES_THE_COVER_WAITS_OUT.has(reason)) {
    return false;
  }

  return true;
}

/**
 * What a publication still waiting for its AI cover does next (decision of 07/12/2026: hold the
 * listing until the cover exists, retrying by itself). A lack of credit, a missing key or a rate
 * limit is waited out for as long as it lasts; the AI failing on the photo itself gives up after
 * {@link PUBLISH_COVER_FAILURES_BEFORE_GIVING_UP} tries.
 *
 * @param failures - The failed automatic cover runs of this reseller and product.
 */
export function nextPublishCoverStep(
  failures: readonly CoverFailure[],
  now: Date,
): PublishCoverStep {
  const photoFailures = failures.filter(({ reason }) => isFailureOfThePhoto(reason));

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

/** The failure a waiting publication reports: the newest one, so the team sees what holds it. */
export function latestCoverFailure(failures: readonly CoverFailure[]): string | null {
  const newest = failures.toSorted(
    (first, second) => second.failedAt.getTime() - first.failedAt.getTime(),
  )[0];
  return newest?.reason ?? null;
}

/**
 * Shown to the reseller while the publication waits for its cover; it says nothing about the
 * AI credit, which only the team hears about (decision of 07/12/2026). The web reads it to tell a
 * listing waiting for its cover apart from one still going out.
 */
export const AI_COVER_WAITING_REASON =
  "Estamos fazendo a foto da capa deste anúncio. Ele vai ao ar sozinho assim que ela ficar pronta.";
