// Same guard as the Shopee conversion: a tiny file can declare a huge canvas.
const MAX_INPUT_PIXELS = 25_000_000;

/**
 * Re-encodes a photo in its own format with no metadata at all: no EXIF, XMP, ICC profile, text
 * chunks or provenance blocks. The pixels and size stay the same; the EXIF orientation is applied
 * to the pixels first, so the photo does not turn once its orientation tag is gone.
 *
 * @throws When the bytes are not an image sharp can read.
 */
export async function withoutMetadata(bytes: Uint8Array): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  // sharp drops every metadata block unless keepMetadata()/withMetadata() is called.
  return sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS }).rotate().toBuffer();
}
