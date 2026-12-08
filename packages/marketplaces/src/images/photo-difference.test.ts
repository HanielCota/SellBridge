import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { photoDifference } from "./photo-difference.ts";

async function productOnWhite(): Promise<Buffer> {
  const product = await sharp({
    create: { width: 120, height: 300, channels: 3, background: "#d6457a" },
  })
    .png()
    .toBuffer();
  return sharp({ create: { width: 512, height: 512, channels: 3, background: "#ffffff" } })
    .composite([{ input: product, left: 196, top: 106 }])
    .png()
    .toBuffer();
}

describe("photoDifference", () => {
  it("sees the same photo with a wider white border and another format as the same", async () => {
    const photo = await productOnWhite();
    const padded = await sharp(photo)
      .extend({ top: 90, bottom: 90, left: 90, right: 90, background: "#ffffff" })
      .jpeg({ quality: 70 })
      .toBuffer();

    expect(await photoDifference(photo, padded)).toBeLessThan(0.03);
  });

  it("sees a photo on a coloured scene as very different from one on white", async () => {
    const photo = await productOnWhite();
    const scene = await sharp(photo).negate({ alpha: false }).png().toBuffer();

    expect(await photoDifference(photo, scene)).toBeGreaterThan(0.2);
  });

  it("throws when a photo cannot be read", async () => {
    const photo = await productOnWhite();

    await expect(photoDifference(photo, new Uint8Array([1, 2, 3]))).rejects.toThrow(
      /unsupported image format|Input buffer/,
    );
  });
});
