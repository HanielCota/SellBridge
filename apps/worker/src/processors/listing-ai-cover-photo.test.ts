import { describe, expect, it, vi } from "vitest";
import type { ListingAiUsage } from "../lib/listing-ai-provider.ts";
import {
  COVER_MIN_DISTANCE_IN_BITS,
  type CoverTries,
  makeDistinctCover,
} from "./listing-ai-cover-photo.ts";

const SCENES = ["left", "right", "above"].map((camera) => ({ camera, light: "soft" }));
const FAR = COVER_MIN_DISTANCE_IN_BITS * 3;
const NEAR = COVER_MIN_DISTANCE_IN_BITS - 1;

interface Photo {
  readonly same?: boolean | null;
  readonly nearest?: number | null;
  readonly distinctness?: number;
}

function usage(costUsdNanos: number): ListingAiUsage {
  return { inputTokens: 1, textOutputTokens: 0, imageOutputTokens: 1, costUsdNanos };
}

/** An AI whose cover for each camera is described by `photos`; each photo costs 100, a check 1. */
function setup(photos: Record<string, Photo>) {
  const photoOf = (image: Uint8Array) => photos[Buffer.from(image).toString()] ?? {};
  const generate = vi.fn<CoverTries["generate"]>(async ({ camera }) => ({
    value: { image: Buffer.from(camera), imageMimeType: "image/png" },
    usage: usage(100),
  }));
  const check = vi.fn<CoverTries["check"]>(async (image) => {
    const { same = true } = photoOf(image);
    const verdict = same === null ? null : { sameProduct: same, differences: [] };
    return { verdict, usage: usage(1) };
  });
  const tries: CoverTries = {
    draftId: "draft-1",
    scenes: SCENES,
    generate,
    place: async (image) => {
      const { nearest = FAR } = photoOf(image);
      return {
        image: Buffer.from(image),
        fingerprint: "0".repeat(16),
        nearestDistance: nearest,
      };
    },
    check,
    distinctness: async (image) => photoOf(image).distinctness ?? 2,
  };
  return { tries, generate, check };
}

describe("makeDistinctCover", () => {
  it("pays for one cover when the product is kept and no other cover is alike", async () => {
    const { tries, generate } = setup({ left: { nearest: null } });

    const result = await makeDistinctCover(tries);

    expect(result.cover?.image.toString()).toBe("left");
    expect(result.usage?.costUsdNanos).toBe(101);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("tries the next scene when the product changed", async () => {
    const { tries } = setup({ left: { same: false } });

    const result = await makeDistinctCover(tries);

    expect(result.cover?.image.toString()).toBe("right");
    expect(result.usage?.costUsdNanos).toBe(202);
  });

  it("never returns a cover whose product changed, even with no other left", async () => {
    const { tries, generate } = setup({
      left: { same: false },
      right: { same: null },
      above: { same: false },
    });

    const result = await makeDistinctCover(tries);

    expect(result).toMatchObject({ cover: null, error: null, usage: { costUsdNanos: 303 } });
    expect(generate).toHaveBeenCalledTimes(3);
  });

  it("tries the next scene when another reseller's cover is alike", async () => {
    const { tries } = setup({ left: { nearest: NEAR } });

    expect((await makeDistinctCover(tries)).cover?.image.toString()).toBe("right");
  });

  it("tries the next scene when it repeats the supplier's photo", async () => {
    const { tries } = setup({ left: { distinctness: 0.5 } });

    expect((await makeDistinctCover(tries)).cover?.image.toString()).toBe("right");
  });

  it("keeps the least alike cover when all three are alike", async () => {
    const { tries, generate } = setup({
      left: { nearest: 1 },
      right: { nearest: 4 },
      above: { nearest: 2 },
    });

    const result = await makeDistinctCover(tries);

    expect(result.cover?.image.toString()).toBe("right");
    expect(generate).toHaveBeenCalledTimes(3);
  });

  it("keeps the cost of the photo and reports the error when the product check fails", async () => {
    const { tries, check, generate } = setup({});
    const refused = new Error("check unavailable");
    check.mockRejectedValueOnce(refused);

    const result = await makeDistinctCover(tries);

    expect(result).toEqual({ cover: null, usage: usage(100), error: refused });
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("keeps the cover it has when the next try fails", async () => {
    const { tries, generate } = setup({ left: { nearest: NEAR } });
    generate.mockResolvedValueOnce({
      value: { image: Buffer.from("left"), imageMimeType: "image/png" },
      usage: usage(100),
    });
    generate.mockRejectedValueOnce(new Error("timeout"));

    const result = await makeDistinctCover(tries);

    expect(result.cover?.image.toString()).toBe("left");
    expect(result.error).toBeNull();
  });
});
