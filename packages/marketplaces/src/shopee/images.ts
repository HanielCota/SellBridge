import { logger } from "@sellbridge/shared/logger";
import { hostnameWithoutBrackets, isNonPublicAddress } from "@sellbridge/shared/network-address";
import { z } from "zod";
import { isRetryableError, marketplaceError } from "../errors.ts";
import {
  downloadPublicFile,
  MAX_IMAGE_BYTES,
  NonPublicImageAddressError,
} from "../tiktok-shop/image-download.ts";
import { resolveHostWithDns } from "../tiktok-shop/images.ts";
import { requestPublic, type ShopeeContext } from "./client.ts";

const MAX_PRODUCT_IMAGES = 9;
const JPEG_QUALITY = 90;
// A small, highly compressed WebP can declare 16383x16383 pixels and take over 2 GB to decode.
const MAX_WEBP_PIXELS = 25_000_000;
// Shopee upload_image accepts only JPG, JPEG and PNG; webp photos are converted to JPEG first.
const ACCEPTED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const imageSchema = z.object({
  image_info: z.object({ image_id: z.string().min(1) }),
});

function downloadError(position: number, retryable: boolean) {
  return marketplaceError(
    `Não foi possível baixar a foto ${position} para a Shopee. Use um link HTTPS público para uma imagem JPG, PNG ou WebP de até 10 MB.`,
    { retryable },
  );
}

async function convertToJpeg(bytes: Uint8Array<ArrayBuffer>, position: number) {
  const { default: sharp } = await import("sharp");
  let jpeg: Uint8Array<ArrayBuffer>;
  try {
    const image = sharp(bytes, { limitInputPixels: MAX_WEBP_PIXELS });
    // The content type comes from the remote server; decode only real WebP content.
    const { format } = await image.metadata();
    if (format !== "webp") {
      throw new Error(`expected webp content, got ${format}`);
    }

    const converted = await image
      .rotate()
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer();
    jpeg = new Uint8Array(converted);
  } catch (error) {
    logger.warn("shopee.image_conversion_failed", {
      position,
      reason: error instanceof Error ? error.message : String(error),
    });
    throw downloadError(position, false);
  }

  if (jpeg.length > MAX_IMAGE_BYTES) {
    throw downloadError(position, false);
  }

  return jpeg;
}

async function toShopeeFormat(bytes: Uint8Array<ArrayBuffer>, mime: string, position: number) {
  if (mime === "image/png") {
    return { bytes, mime, fileName: "photo.png" };
  }

  if (mime === "image/jpeg") {
    return { bytes, mime, fileName: "photo.jpg" };
  }

  return { bytes: await convertToJpeg(bytes, position), mime: "image/jpeg", fileName: "photo.jpg" };
}

async function uploadImage(context: ShopeeContext, source: string, position: number) {
  const url = URL.parse(source);
  if (
    url === null ||
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    isNonPublicAddress(hostnameWithoutBrackets(url.hostname))
  ) {
    throw downloadError(position, false);
  }

  const download =
    context.config.downloadImage ??
    downloadPublicFile(resolveHostWithDns, MAX_IMAGE_BYTES, () => downloadError(position, false));
  let photo: Awaited<ReturnType<typeof download>>;
  try {
    photo = await download(url);
  } catch (error) {
    throw downloadError(
      position,
      !(error instanceof NonPublicImageAddressError) && isRetryableError(error),
    );
  }

  const mime = photo.contentType.split(";")[0]?.toLowerCase();
  if (
    photo.status !== 200 ||
    mime === undefined ||
    !ACCEPTED_MIME_TYPES.has(mime) ||
    photo.bytes.length === 0 ||
    photo.bytes.length > MAX_IMAGE_BYTES
  ) {
    throw downloadError(position, photo.status >= 500 || photo.status === 429);
  }

  const image = await toShopeeFormat(photo.bytes, mime, position);
  const form = new FormData();
  form.set("image", new Blob([image.bytes], { type: image.mime }), image.fileName);
  form.set("scene", "normal");
  const uploaded = await requestPublic(context, {
    path: "/api/v2/media_space/upload_image",
    payload: "response",
    schema: imageSchema,
    form,
  });
  return uploaded.image_info.image_id;
}

export async function uploadImages(context: ShopeeContext, sources: readonly string[]) {
  if (sources.length === 0) {
    throw marketplaceError("A Shopee exige pelo menos uma foto do produto.", { retryable: false });
  }

  const images: string[] = [];
  for (const [index, source] of sources.slice(0, MAX_PRODUCT_IMAGES).entries()) {
    images.push(await uploadImage(context, source, index + 1));
  }

  return images;
}
