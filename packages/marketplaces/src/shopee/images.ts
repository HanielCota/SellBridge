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
const MAX_LOGGED_CONTENT_TYPE_LENGTH = 100;
// A small, highly compressed WebP can declare 16383x16383 pixels and take over 2 GB to decode.
const MAX_WEBP_PIXELS = 25_000_000;
// Shopee upload_image accepts only JPG, JPEG and PNG; webp photos are converted to JPEG first.
const ACCEPTED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const imageSchema = z.object({
  image_info: z.object({ image_id: z.string().min(1) }),
});

/**
 * A passing failure (the photo's site slow, busy or asking to wait) says nothing about the link;
 * only a final one asks for a different photo link.
 */
function downloadError(position: number, retryable: boolean) {
  if (retryable) {
    return marketplaceError(
      `Não foi possível baixar a foto ${position} agora: o site onde ela fica não respondeu. Tente de novo daqui a pouco.`,
      { retryable },
    );
  }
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

type DownloadFailureReason =
  | "rejected_url"
  | "non_public_address"
  | "too_large"
  | "network"
  | "http_status"
  | "content_type"
  | "empty";

// Logs only the host, never the full URL: supplier links can carry tokens in the query string.
function logDownloadFailure(
  position: number,
  host: string | null,
  reason: DownloadFailureReason,
  detail: Record<string, string | number> = {},
) {
  logger.warn("shopee.image_download_failed", { position, host, reason, ...detail });
}

function acceptedUrl(source: string): URL | null {
  const url = URL.parse(source);
  if (
    url === null ||
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    isNonPublicAddress(hostnameWithoutBrackets(url.hostname))
  ) {
    return null;
  }

  return url;
}

function thrownFailureReason(error: unknown, tooLarge: Error): DownloadFailureReason {
  if (error === tooLarge) {
    return "too_large";
  }

  if (error instanceof NonPublicImageAddressError) {
    return "non_public_address";
  }

  return "network";
}

async function downloadPhoto(context: ShopeeContext, url: URL, position: number) {
  const tooLarge = downloadError(position, false);
  const download =
    context.config.downloadImage ??
    downloadPublicFile(resolveHostWithDns, MAX_IMAGE_BYTES, () => tooLarge);
  try {
    return await download(url);
  } catch (error) {
    const reason = thrownFailureReason(error, tooLarge);
    const errorName = error instanceof Error ? error.name : typeof error;
    logDownloadFailure(position, url.hostname, reason, { errorName });
    throw downloadError(position, reason === "network" && isRetryableError(error));
  }
}

function rejectedPhotoReason(
  photo: { readonly status: number; readonly bytes: Uint8Array },
  mime: string | undefined,
): DownloadFailureReason | null {
  if (photo.status !== 200) {
    return "http_status";
  }

  if (mime === undefined || !ACCEPTED_MIME_TYPES.has(mime)) {
    return "content_type";
  }

  if (photo.bytes.length === 0) {
    return "empty";
  }

  if (photo.bytes.length > MAX_IMAGE_BYTES) {
    return "too_large";
  }

  return null;
}

async function uploadImage(context: ShopeeContext, source: string, position: number) {
  const url = acceptedUrl(source);
  if (url === null) {
    logDownloadFailure(position, URL.parse(source)?.hostname ?? null, "rejected_url");
    throw downloadError(position, false);
  }

  const photo = await downloadPhoto(context, url, position);
  const mime = photo.contentType.split(";")[0]?.toLowerCase();
  const rejected = rejectedPhotoReason(photo, mime);
  if (rejected !== null || mime === undefined) {
    logDownloadFailure(position, url.hostname, rejected ?? "content_type", {
      status: photo.status,
      contentType: (mime ?? "").slice(0, MAX_LOGGED_CONTENT_TYPE_LENGTH),
    });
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

/** Uploads one photo per variation option, in order: Shopee shows each on its option button. */
export async function uploadOptionImages(
  context: ShopeeContext,
  sources: readonly string[],
): Promise<string[]> {
  const images: string[] = [];
  for (const [index, source] of sources.entries()) {
    images.push(await uploadImage(context, source, index + 1));
  }
  return images;
}

export async function uploadImages(context: ShopeeContext, sources: readonly string[]) {
  if (sources.length === 0) {
    throw marketplaceError("Faltam fotos no cadastro do fornecedor.", {
      retryable: false,
      fixedBy: "supplier",
    });
  }

  const images: string[] = [];
  for (const [index, source] of sources.slice(0, MAX_PRODUCT_IMAGES).entries()) {
    images.push(await uploadImage(context, source, index + 1));
  }

  return images;
}
