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
 * 0.03, one turned 10 degrees about 0.05; recalibrate from the `listing_ai.cover_similarity` logs.
 */
export const COVER_TOO_SIMILAR_BELOW = 0.05;
/** Covers made again by themselves when too similar, front then three-quarter; never top-down. */
export const COVER_RETRY_ANGLES: readonly CameraAngle[] = ["front", "threeQuarter"];

interface ImageResult {
  readonly value: GeneratedPhoto | null;
  readonly usage: ListingAiUsage | null;
}

export interface CoverCheck {
  readonly draftId: string;
  readonly firstAngle: CameraAngle;
  /** Asks the AI for one cover on white from this angle. */
  readonly generate: (angle: CameraAngle) => Promise<ImageResult>;
  /** How different a cover looks from the supplier's photo, 0 to 1. */
  readonly differenceFromSupplier: (image: Buffer) => Promise<number>;
}

interface Candidate {
  readonly value: GeneratedPhoto;
  readonly difference: number;
}

async function scored(check: CoverCheck, value: GeneratedPhoto, angle: CameraAngle) {
  try {
    const difference = await check.differenceFromSupplier(value.image);
    logger.info("listing_ai.cover_similarity", {
      draftId: check.draftId,
      angle,
      difference: Number(difference.toFixed(3)),
      tooSimilar: difference < COVER_TOO_SIMILAR_BELOW,
    });
    return { value, difference };
  } catch (error) {
    logger.warn("listing_ai.cover_similarity_unreadable", {
      draftId: check.draftId,
      reason: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
}

/** One more cover from another angle; a failure keeps the covers already made. */
async function retry(check: CoverCheck, angle: CameraAngle): Promise<ImageResult | null> {
  try {
    return await check.generate(angle);
  } catch (error) {
    logger.warn("listing_ai.cover_retry_failed", {
      draftId: check.draftId,
      angle,
      reason: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
}

/**
 * Makes the AI cover and, while it still looks too much like the supplier's photo, makes it again
 * from another angle (decision of 04/12/2026), once per angle in {@link COVER_RETRY_ANGLES}. The
 * least similar cover wins; the usage of every try is added up. None of this spends a reseller
 * attempt: it all happens inside one draft.
 */
export async function coverUnlikeSupplier(check: CoverCheck): Promise<ImageResult> {
  const first = await check.generate(check.firstAngle);

  if (first.value === null) {
    return first;
  }

  let best: Candidate | null = await scored(check, first.value, check.firstAngle);
  let usage = first.usage;

  for (const angle of COVER_RETRY_ANGLES) {
    if (best === null || best.difference >= COVER_TOO_SIMILAR_BELOW) {
      break;
    }

    const next = await retry(check, angle);

    if (next === null) {
      break;
    }

    usage = sumUsage(usage, next.usage);
    const candidate = next.value === null ? null : await scored(check, next.value, angle);

    if (candidate !== null && candidate.difference > best.difference) {
      best = candidate;
    }
  }

  return { value: best?.value ?? first.value, usage };
}
