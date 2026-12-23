import type { PlacedCover } from "@sellbridge/marketplaces";
import { logger } from "@sellbridge/shared/logger";
import type { CoverScene } from "../lib/cover-scene.ts";
import { type GeneratedPhoto, type ListingAiUsage, sumUsage } from "../lib/listing-ai-provider.ts";
import type { ProductVerdict } from "../lib/product-check.ts";

/**
 * Bits of the 64-bit fingerprint that must differ from every other cover of the product. Measured
 * on 21/12/2026 on 51 real AI covers: as the AI made them the closest pair differed by 0 to 7 in
 * most products, with our size and position by 8 or more in all but two of 45.
 */
export const COVER_MIN_DISTANCE_IN_BITS = 6;

export interface CoverTries {
  readonly draftId: string;
  readonly scenes: readonly CoverScene[];
  /** Asks the AI for the cover in this scene. */
  readonly generate: (
    scene: CoverScene,
  ) => Promise<{ value: GeneratedPhoto | null; usage: ListingAiUsage | null }>;
  /** Gives the product the size and position least like the other covers. */
  readonly place: (image: Uint8Array) => Promise<PlacedCover>;
  /** Whether the photo still shows the supplier's product. */
  readonly check: (
    image: Uint8Array,
  ) => Promise<{ verdict: ProductVerdict | null; usage: ListingAiUsage | null }>;
  /** How far the photo is from the supplier's and the reseller's own: below 1 repeats one. */
  readonly distinctness: (image: Uint8Array) => Promise<number>;
}

interface Candidate {
  readonly cover: PlacedCover;
  readonly distinctness: number;
}

interface Try {
  readonly candidate: Candidate | null;
  readonly usage: ListingAiUsage | null;
  /** What stopped the try; null when the AI answered, even with a photo we refused. */
  readonly error: unknown;
}

export interface CoverResult {
  readonly cover: PlacedCover | null;
  readonly usage: ListingAiUsage | null;
  /** Set only when there is no cover because a request failed. */
  readonly error: unknown;
}

function logRefusal(draftId: string, verdict: ProductVerdict | null): void {
  logger.warn("listing_ai.cover_product_changed", {
    draftId,
    confirmed: verdict !== null,
    differences: verdict?.differences.map((text) => text.replaceAll(/\s+/gu, " ").slice(0, 120)),
  });
}

function othersDistinctness({ nearestDistance }: PlacedCover): number {
  return nearestDistance === null
    ? Number.POSITIVE_INFINITY
    : nearestDistance / COVER_MIN_DISTANCE_IN_BITS;
}

async function tryScene(tries: CoverTries, scene: CoverScene): Promise<Try> {
  let usage: ListingAiUsage | null = null;

  try {
    const generated = await tries.generate(scene);
    usage = generated.usage;

    if (generated.value === null) {
      return { candidate: null, usage, error: null };
    }

    const cover = await tries.place(generated.value.image);
    const { verdict, usage: checkUsage } = await tries.check(cover.image);
    usage = sumUsage(usage, checkUsage);

    if (verdict?.sameProduct !== true) {
      logRefusal(tries.draftId, verdict);
      return { candidate: null, usage, error: null };
    }

    const distinctness = Math.min(
      othersDistinctness(cover),
      await tries.distinctness(generated.value.image),
    );
    logger.info("listing_ai.cover_distance", {
      draftId: tries.draftId,
      nearestDistanceInBits: cover.nearestDistance,
      tooSimilar: distinctness < 1,
    });
    return { candidate: { cover, distinctness }, usage, error: null };
  } catch (error) {
    return { candidate: null, usage, error };
  }
}

/**
 * Makes one reseller's cover, trying the next scene while the product changed or the cover repeats
 * another one (decision of 21/12/2026). A cover whose product was not confirmed is never returned;
 * when every confirmed one is still alike, the least alike wins. The usage of all tries adds up.
 */
export async function makeDistinctCover(tries: CoverTries): Promise<CoverResult> {
  let best: Candidate | null = null;
  let usage: ListingAiUsage | null = null;

  for (const scene of tries.scenes) {
    const attempt = await tryScene(tries, scene);
    usage = sumUsage(usage, attempt.usage);

    if (attempt.error !== null) {
      logger.warn("listing_ai.cover_try_failed", {
        draftId: tries.draftId,
        keptEarlierCover: best !== null,
        reason: attempt.error instanceof Error ? attempt.error.message : "unknown",
      });
      return { cover: best?.cover ?? null, usage, error: best === null ? attempt.error : null };
    }

    if (
      attempt.candidate !== null &&
      (best === null || attempt.candidate.distinctness > best.distinctness)
    ) {
      best = attempt.candidate;
    }

    if (best !== null && best.distinctness >= 1) {
      break;
    }
  }

  return { cover: best?.cover ?? null, usage, error: null };
}
