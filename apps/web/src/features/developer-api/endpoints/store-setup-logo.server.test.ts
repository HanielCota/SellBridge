import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { isValidStoreSetupLogo } from "./store-setup-logo.server";

describe("Loja Pronta logos", () => {
  const pixels = { create: { width: 8, height: 8, channels: 3 as const, background: "red" } };

  it("accepts a complete image of the advertised format", async () => {
    const image = await sharp(pixels).png().toBuffer();
    await expect(
      isValidStoreSetupLogo({ mime: "image/png", base64: image.toString("base64") }),
    ).resolves.toBe(true);
  });

  it("rejects a JPEG that ends before all image data is present", async () => {
    const image = await sharp(pixels).jpeg().toBuffer();
    const incomplete = image.subarray(0, -2);
    await expect(
      isValidStoreSetupLogo({ mime: "image/jpeg", base64: incomplete.toString("base64") }),
    ).resolves.toBe(false);
  });
});
