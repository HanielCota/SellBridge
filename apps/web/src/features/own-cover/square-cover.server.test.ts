import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { WHOLE_PHOTO } from "./cover-framing";
import { squareCover, uprightPhoto } from "./square-cover.server";

const RED = "#c81414";

function photo(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: RED } });
}

async function pixelAt(bytes: Uint8Array, left: number, top: number) {
  const raw = await sharp(bytes).extract({ left, top, width: 1, height: 1 }).raw().toBuffer();
  return [...raw];
}

function isWhite(pixel: readonly number[]) {
  return pixel.every((channel) => channel > 245);
}

describe("squareCover", () => {
  it("turns a wide photo into a square with white above and below", async () => {
    const upright = await uprightPhoto(await photo(1200, 600).jpeg().toBuffer());

    const cover = await squareCover(upright, WHOLE_PHOTO);

    const { width, height, format } = await sharp(cover).metadata();
    expect({ width, height, format }).toEqual({ width: 1200, height: 1200, format: "jpeg" });
    expect(isWhite(await pixelAt(cover, 600, 20))).toBe(true);
    expect(isWhite(await pixelAt(cover, 600, 1180))).toBe(true);
    expect(isWhite(await pixelAt(cover, 600, 600))).toBe(false);
  });

  it("fills the square once the photo is close enough", async () => {
    const upright = await uprightPhoto(await photo(2000, 1000).png().toBuffer());

    const cover = await squareCover(upright, { zoom: 2, offsetX: 0, offsetY: 0 });

    expect((await sharp(cover).metadata()).width).toBe(1000);
    expect(isWhite(await pixelAt(cover, 500, 5))).toBe(false);
  });

  it("refuses a framing that leaves the photo out", async () => {
    const upright = await uprightPhoto(await photo(2000, 1000).png().toBuffer());

    await expect(squareCover(upright, { zoom: 3, offsetX: 3, offsetY: 0 })).rejects.toMatchObject({
      userMessage: "O produto ficou fora da foto. Ajuste a foto de novo.",
    });
  });
});

describe("uprightPhoto", () => {
  it("turns a phone photo the right way up and drops where it was taken", async () => {
    const sideways = await photo(1200, 600)
      .withExif({ IFD0: { Make: "Phone" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();

    const upright = await uprightPhoto(sideways);
    const cover = await squareCover(upright, WHOLE_PHOTO);

    expect([upright.width, upright.height]).toEqual([600, 1200]);
    expect((await sharp(cover).metadata()).exif).toBeUndefined();
  });

  it("puts a photo without background on white", async () => {
    const clear = await sharp({
      create: { width: 600, height: 600, channels: 4, background: "#c8141400" },
    })
      .png()
      .toBuffer();

    expect(isWhite(await pixelAt((await uprightPhoto(clear)).bytes, 300, 300))).toBe(true);
  });

  it("refuses a photo smaller than the marketplaces take", async () => {
    const small = await photo(1200, 499).jpeg().toBuffer();

    await expect(uprightPhoto(small)).rejects.toMatchObject({
      userMessage: "Essa foto é pequena demais (1200 × 499). Escolha uma com pelo menos 500 × 500.",
    });
  });

  it("refuses bytes that are not a photo", async () => {
    await expect(uprightPhoto(new Uint8Array([1, 2, 3]))).rejects.toMatchObject({
      userMessage: "Não conseguimos abrir essa foto. Escolha uma foto em JPG ou PNG.",
    });
  });
});
