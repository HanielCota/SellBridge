import { logger } from "@sellbridge/shared/logger";
import {
  type CameraAngle,
  type GeneratedPhoto,
  type ListingAiUsage,
  sumUsage,
} from "../lib/listing-ai-provider.ts";

/**
 * Below this difference (0 = same picture, 1 = opposite) an AI cover still repeats the supplier's
 * photo. Measured on 04/12/2026 on test photos: the same photo re-saved or resized scored up to
 * 0.03, one turned 10 degrees about 0.05; recalibrate from the `listing_ai.photo_similarity` logs.
 */
export const COVER_TOO_SIMILAR_BELOW = 0.05;
/**
 * Below this difference a photo that keeps its scene repeats the other one. Measured on 05/12/2026
 * on real AI photos: the same request made twice scored 0.009 to 0.029, the same scene from
 * another angle 0.040 to 0.070.
 */
export const SAME_SCENE_TOO_SIMILAR_BELOW = 0.03;

interface ImageResult {
  readonly value: GeneratedPhoto | null;
  readonly usage: ListingAiUsage | null;
}

/** A picture the new photo must not repeat: the supplier's, or an earlier AI try of that photo. */
export interface PhotoReference {
  readonly kind: "supplier" | "earlier_attempt";
  readonly image: Uint8Array;
  readonly tooSimilarBelow: number;
}

export interface PhotoCheck {
  readonly draftId: string;
  readonly firstAngle: CameraAngle;
  /** Angles tried, in order, while the photo still repeats a reference. */
  readonly retryAngles: readonly CameraAngle[];
  readonly references: readonly PhotoReference[];
  /** Asks the AI for one photo from this angle. */
  readonly generate: (angle: CameraAngle) => Promise<ImageResult>;
  /** How different two photos look, 0 to 1. */
  readonly difference: (first: Uint8Array, second: Uint8Array) => Promise<number>;
}

interface Candidate {
  readonly value: GeneratedPhoto;
  /** The closest reference's difference over its limit: below 1 means it repeats that reference. */
  readonly distinctness: number;
}

const NOTHING_TO_REPEAT = Number.POSITIVE_INFINITY;

/**
 * The closest reference's difference over its limit: below 1 the photo repeats that reference.
 * Null when the photos cannot be compared.
 */
export async function photoDistinctness(
  check: Pick<PhotoCheck, "draftId" | "references" | "difference">,
  image: Uint8Array,
  angle: CameraAngle | "cover",
): Promise<number | null> {
  try {
    const comparisons = await Promise.all(
      check.references.map(async (reference) => {
        const difference = await check.difference(reference.image, image);

        if (!Number.isFinite(difference)) {
          throw new Error(`photo difference is not a number: ${difference}`);
        }

        return { kind: reference.kind, difference, ratio: difference / reference.tooSimilarBelow };
      }),
    );
    const closest = comparisons.toSorted((left, right) => left.ratio - right.ratio).at(0);
    const distinctness = closest?.ratio ?? NOTHING_TO_REPEAT;
    logger.info("listing_ai.photo_similarity", {
      draftId: check.draftId,
      angle,
      closest: closest?.kind ?? "none",
      difference: closest === undefined ? null : Number(closest.difference.toFixed(3)),
      tooSimilar: distinctness < 1,
    });
    return distinctness;
  } catch (error) {
    logger.warn("listing_ai.photo_similarity_unreadable", {
      draftId: check.draftId,
      reason: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
}

async function scored(
  check: PhotoCheck,
  value: GeneratedPhoto,
  angle: CameraAngle,
): Promise<Candidate | null> {
  const distinctness = await photoDistinctness(check, value.image, angle);
  return distinctness === null ? null : { value, distinctness };
}

/** One more photo from another angle; a failure keeps the photos already made. */
async function retry(check: PhotoCheck, angle: CameraAngle): Promise<ImageResult | null> {
  try {
    return await check.generate(angle);
  } catch (error) {
    logger.warn("listing_ai.photo_retry_failed", {
      draftId: check.draftId,
      angle,
      reason: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
}

/**
 * Makes the AI photo and, while it still looks too much like the supplier's photo or an earlier AI
 * try of the same photo, makes it again from the next angle in `retryAngles` (decisions of
 * 04/12/2026 and 05/12/2026). The least similar photo wins; the usage of every try is added up.
 * None of this spends a reseller attempt: it all happens inside one draft.
 */
export async function photoUnlikeEarlier(check: PhotoCheck): Promise<ImageResult> {
  const first = await check.generate(check.firstAngle);

  if (first.value === null) {
    return first;
  }

  let best: Candidate | null = await scored(check, first.value, check.firstAngle);
  let usage = first.usage;

  for (const angle of check.retryAngles) {
    if (best === null || best.distinctness >= 1) {
      break;
    }

    const next = await retry(check, angle);

    if (next === null) {
      break;
    }

    usage = sumUsage(usage, next.usage);
    const candidate = next.value === null ? null : await scored(check, next.value, angle);

    if (candidate !== null && candidate.distinctness > best.distinctness) {
      best = candidate;
    }
  }

  return { value: best?.value ?? first.value, usage };
}
