import sharp from "sharp";
import type { StoreSetupProfile } from "@sellbridge/shared/developer-api";

const MAX_LOGO_PIXELS = 4_194_304;

export async function isValidStoreSetupLogo(logo: NonNullable<StoreSetupProfile["logo"]>) {
  const expected = logo.mime === "image/png" ? "png" : "jpeg";
  try {
    const image = sharp(Buffer.from(logo.base64, "base64"), {
      failOn: "warning",
      limitInputPixels: MAX_LOGO_PIXELS,
    });
    const { format, width, height } = await image.metadata();
    if (format !== expected || width * height > MAX_LOGO_PIXELS) {
      return false;
    }
    await image.stats();
    return true;
  } catch {
    return false;
  }
}
