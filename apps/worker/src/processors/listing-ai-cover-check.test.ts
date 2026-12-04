import { describe, expect, it, vi } from "vitest";
import type { CameraAngle, GeneratedPhoto, ListingAiUsage } from "../lib/listing-ai-provider.ts";
import { COVER_TOO_SIMILAR_BELOW, coverUnlikeSupplier } from "./listing-ai-cover-check.ts";

const TOO_SIMILAR = COVER_TOO_SIMILAR_BELOW / 2;
const DIFFERENT = COVER_TOO_SIMILAR_BELOW * 4;

function cover(name: string): GeneratedPhoto {
  return { image: Buffer.from(name), imageMimeType: "image/png" };
}

function usage(costUsdNanos: number): ListingAiUsage {
  return { inputTokens: 1, textOutputTokens: 0, imageOutputTokens: 1, costUsdNanos };
}

/** An AI that answers each try with the next cover, and a comparison scoring each by name. */
function setup(covers: string[], differences: Record<string, number>) {
  const answers = [...covers];
  const generate = vi.fn<
    (angle: CameraAngle) => Promise<{ value: GeneratedPhoto; usage: ListingAiUsage }>
  >(async () => ({ value: cover(answers.shift() ?? "none"), usage: usage(100) }));
  const differenceFromSupplier = vi.fn<(image: Buffer) => Promise<number>>(
    async (image) => differences[image.toString()] ?? 0,
  );
  return { generate, differenceFromSupplier };
}

describe("coverUnlikeSupplier", () => {
  it("keeps the first cover when it already looks different", async () => {
    const { generate, differenceFromSupplier } = setup(["first"], { first: DIFFERENT });

    const result = await coverUnlikeSupplier({
      draftId: "draft-1",
      firstAngle: "threeQuarter",
      generate,
      differenceFromSupplier,
    });

    expect(result.value?.image.toString()).toBe("first");
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("makes the cover again from the front when it repeats the supplier photo", async () => {
    const { generate, differenceFromSupplier } = setup(["first", "second"], {
      first: TOO_SIMILAR,
      second: DIFFERENT,
    });

    const result = await coverUnlikeSupplier({
      draftId: "draft-1",
      firstAngle: "threeQuarter",
      generate,
      differenceFromSupplier,
    });

    expect(result.value?.image.toString()).toBe("second");
    expect(generate.mock.calls.map(([angle]) => angle)).toEqual(["threeQuarter", "front"]);
    expect(result.usage?.costUsdNanos).toBe(200);
  });

  it("stops after two more tries and keeps the least similar cover", async () => {
    const { generate, differenceFromSupplier } = setup(["first", "second", "third", "fourth"], {
      first: 0.01,
      second: 0.03,
      third: 0.02,
    });

    const result = await coverUnlikeSupplier({
      draftId: "draft-1",
      firstAngle: "threeQuarter",
      generate,
      differenceFromSupplier,
    });

    expect(result.value?.image.toString()).toBe("second");
    expect(generate).toHaveBeenCalledTimes(3);
    expect(generate.mock.calls.map(([angle]) => angle)).not.toContain("topDown");
    expect(result.usage?.costUsdNanos).toBe(300);
  });

  it("keeps the cover it has when a new try fails", async () => {
    const { generate, differenceFromSupplier } = setup(["first"], { first: TOO_SIMILAR });
    generate.mockImplementationOnce(async () => ({ value: cover("first"), usage: usage(100) }));
    generate.mockRejectedValueOnce(new Error("timeout"));

    const result = await coverUnlikeSupplier({
      draftId: "draft-1",
      firstAngle: "threeQuarter",
      generate,
      differenceFromSupplier,
    });

    expect(result.value?.image.toString()).toBe("first");
    expect(result.usage?.costUsdNanos).toBe(100);
  });

  it("keeps the first cover without paying again when the photos cannot be compared", async () => {
    const { generate, differenceFromSupplier } = setup(["first"], {});
    differenceFromSupplier.mockRejectedValueOnce(new Error("unreadable"));

    const result = await coverUnlikeSupplier({
      draftId: "draft-1",
      firstAngle: "threeQuarter",
      generate,
      differenceFromSupplier,
    });

    expect(result.value?.image.toString()).toBe("first");
    expect(generate).toHaveBeenCalledTimes(1);
  });
});
