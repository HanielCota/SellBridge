import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { coverFingerprint, fingerprintDistance, parseFingerprint } from "./cover-fingerprint.ts";
import { placedUnlike } from "./cover-placement.ts";

const SIDE = 400;

/** A two-colour product on the almost white background the image AI makes. */
async function productPhoto(left = 100, top = 60, background = "#fdfdfd"): Promise<Buffer> {
  const label = await sharp({
    create: { width: 80, height: 60, channels: 3, background: "#1f4fd8" },
  })
    .png()
    .toBuffer();
  const product = await sharp({
    create: { width: 200, height: 280, channels: 3, background: "#d6457a" },
  })
    .composite([{ input: label, left: 90, top: 40 }])
    .png()
    .toBuffer();
  return sharp({ create: { width: SIDE, height: SIDE, channels: 3, background } })
    .composite([{ input: product, left, top }])
    .png()
    .toBuffer();
}

function distance(first: string, second: string): number {
  return fingerprintDistance(parseFingerprint(first), parseFingerprint(second));
}

async function pixelAt(image: Buffer, left: number, top: number): Promise<number[]> {
  const pixel = await sharp(image).extract({ left, top, width: 1, height: 1 }).raw().toBuffer();
  return [...pixel];
}

describe("placedUnlike", () => {
  it("gives eight resellers of the very same photo covers that do not look like copies", async () => {
    const photo = await productPhoto();
    const covers: string[] = [];

    for (const reseller of Array.from({ length: 8 }, (_, index) => index)) {
      const { fingerprint } = await placedUnlike(photo, covers, reseller * 31);
      covers.push(fingerprint);
    }

    const distances = covers.flatMap((cover, index) =>
      covers.slice(index + 1).map((other) => distance(cover, other)),
    );
    expect(Math.min(...distances)).toBeGreaterThanOrEqual(6);
  });

  it("says how far the closest known cover is", async () => {
    const photo = await productPhoto();
    const first = await placedUnlike(photo, [], 0);

    const second = await placedUnlike(photo, [first.fingerprint], 0);

    expect(first.nearestDistance).toBeNull();
    expect(second.nearestDistance).toBe(distance(first.fingerprint, second.fingerprint));
  });

  it("keeps the photo size and puts the product whole on pure white", async () => {
    const { image, fingerprint } = await placedUnlike(await productPhoto(), [], 7);
    const { data, info } = await sharp(image)
      .trim({ background: "#ffffff", threshold: 1 })
      .toBuffer({ resolveWithObject: true });

    expect(await sharp(image).metadata()).toMatchObject({ width: SIDE, height: SIDE });
    expect(await pixelAt(image, 0, 0)).toEqual([255, 255, 255]);
    expect(info.width / info.height).toBeCloseTo(200 / 280, 1);
    expect(info.height / SIDE).toBeGreaterThanOrEqual(0.73);
    expect(data.length).toBeGreaterThan(0);
    expect(fingerprint).toBe(await coverFingerprint(image));
  });

  it("leaves a product cut by the frame where it is", async () => {
    const photo = await productPhoto(0, 60);

    const { fingerprint } = await placedUnlike(photo, [], 7);

    expect(fingerprint).toBe(await coverFingerprint(photo));
  });

  it("leaves a photo that is not on white as it is", async () => {
    const photo = await productPhoto(100, 60, "#c9b28f");

    const { fingerprint } = await placedUnlike(photo, [], 7);

    expect(fingerprint).toBe(await coverFingerprint(photo));
  });

  it("throws when the photo cannot be read", async () => {
    await expect(placedUnlike(new Uint8Array([1, 2, 3]), [], 0)).rejects.toThrow(
      /unsupported image format|Input buffer/u,
    );
  });
});

describe("coverFingerprint", () => {
  it("stays close when the same photo is only saved again in another format", async () => {
    const photo = await productPhoto();
    const saved = await sharp(photo).jpeg({ quality: 60 }).toBuffer();

    expect(distance(await coverFingerprint(photo), await coverFingerprint(saved))).toBeLessThan(3);
  });
});

describe("parseFingerprint", () => {
  it("throws when the text is not sixteen hex digits", () => {
    expect(() => parseFingerprint("xyz")).toThrow("16 hex digits");
  });
});
