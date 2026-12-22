import { COVER_TOO_SIMILAR_BELOW } from "@sellbridge/shared/listing-ai";
import { describe, expect, it, vi } from "vitest";
import type { CameraAngle, GeneratedPhoto, ListingAiUsage } from "../lib/listing-ai-provider.ts";
import {
  COVER_RETRY_ANGLES,
  type PhotoCheck,
  photoUnlikeEarlier,
  SAME_SCENE_TOO_SIMILAR_BELOW,
} from "./listing-ai-photo-check.ts";

const TOO_SIMILAR = COVER_TOO_SIMILAR_BELOW / 2;
const DIFFERENT = COVER_TOO_SIMILAR_BELOW * 4;

function cover(name: string): GeneratedPhoto {
  return { image: Buffer.from(name), imageMimeType: "image/png" };
}

function usage(costUsdNanos: number): ListingAiUsage {
  return { inputTokens: 1, textOutputTokens: 0, imageOutputTokens: 1, costUsdNanos };
}

/** An AI that answers each try with the next cover, and a comparison with the supplier by name. */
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

const SUPPLIER = Buffer.from("supplier");

/** The cover check as the worker runs it, comparing only with the supplier's photo. */
function coverUnlikeSupplier(options: {
  draftId: string;
  firstAngle: CameraAngle;
  generate: PhotoCheck["generate"];
  differenceFromSupplier: (image: Buffer) => Promise<number>;
}) {
  return photoUnlikeEarlier({
    draftId: options.draftId,
    firstAngle: options.firstAngle,
    retryAngles: COVER_RETRY_ANGLES,
    references: [{ kind: "supplier", image: SUPPLIER, tooSimilarBelow: COVER_TOO_SIMILAR_BELOW }],
    generate: options.generate,
    difference: async (_reference, image) => options.differenceFromSupplier(Buffer.from(image)),
  });
}

describe("photoUnlikeEarlier on the cover", () => {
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

/** A gallery photo whose new try is compared with the supplier's photo and one earlier AI try. */
function galleryCheck(answers: string[], differences: Record<string, number>) {
  const queue = [...answers];
  const generate = vi.fn<
    (angle: CameraAngle) => Promise<{ value: GeneratedPhoto; usage: ListingAiUsage }>
  >(async () => ({ value: cover(queue.shift() ?? "none"), usage: usage(100) }));
  const check: PhotoCheck = {
    draftId: "draft-2",
    firstAngle: "front",
    retryAngles: ["threeQuarter", "topDown"],
    references: [
      { kind: "supplier", image: SUPPLIER, tooSimilarBelow: SAME_SCENE_TOO_SIMILAR_BELOW },
      {
        kind: "earlier_attempt",
        image: Buffer.from("earlier"),
        tooSimilarBelow: SAME_SCENE_TOO_SIMILAR_BELOW,
      },
    ],
    generate,
    difference: async (reference, image) =>
      differences[`${Buffer.from(reference).toString()}:${Buffer.from(image).toString()}`] ?? 1,
  };
  return { check, generate };
}

describe("photoUnlikeEarlier on a gallery photo", () => {
  it("makes the photo again from another angle when it repeats an earlier ai try", async () => {
    const { check, generate } = galleryCheck(["same", "turned"], {
      "supplier:same": 0.2,
      "earlier:same": 0,
      "supplier:turned": 0.2,
      "earlier:turned": 0.06,
    });

    const result = await photoUnlikeEarlier(check);

    expect(result.value?.image.toString()).toBe("turned");
    expect(generate.mock.calls.map(([angle]) => angle)).toEqual(["front", "threeQuarter"]);
  });

  it("makes the photo again when it repeats the supplier photo", async () => {
    const { check, generate } = galleryCheck(["copy", "turned"], {
      "supplier:copy": 0.01,
      "supplier:turned": 0.05,
    });

    const result = await photoUnlikeEarlier(check);

    expect(result.value?.image.toString()).toBe("turned");
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("stops after two more tries and keeps the one least like any earlier photo", async () => {
    const { check, generate } = galleryCheck(["first", "second", "third", "fourth"], {
      "earlier:first": 0.005,
      "earlier:second": 0.02,
      "supplier:third": 0.01,
    });

    const result = await photoUnlikeEarlier(check);

    expect(result.value?.image.toString()).toBe("second");
    expect(generate.mock.calls.map(([angle]) => angle)).toEqual([
      "front",
      "threeQuarter",
      "topDown",
    ]);
    expect(result.usage?.costUsdNanos).toBe(300);
  });

  it("keeps a photo that only shares the scene, without paying again", async () => {
    const { check, generate } = galleryCheck(["turned"], {
      "supplier:turned": 0.045,
      "earlier:turned": 0.04,
    });

    const result = await photoUnlikeEarlier(check);

    expect(result.value?.image.toString()).toBe("turned");
    expect(generate).toHaveBeenCalledTimes(1);
  });
});
