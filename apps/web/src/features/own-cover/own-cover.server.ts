import { randomUUID } from "node:crypto";
import { getSellableCatalogProduct, listOwnCoverLinks } from "@sellbridge/database/repositories";
import { validationError } from "@sellbridge/shared/errors";
import { readFormDataWithin } from "@sellbridge/shared/http-body";
import { logger } from "@sellbridge/shared/logger";
import { z } from "zod";
import { checkProductImageBytes } from "@/features/supplier-panel/catalog/product-image-check";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { assertSameOrigin, handleApi, jsonResponse } from "@/lib/server/http";
import { fileNameOfLink, makeRoomInImageFolder } from "@/lib/server/image-folder-quota";
import { fileStorage } from "@/lib/server/storage";
import { requireTenantRequest } from "@/lib/server/tenant-session";
import { assertUploadAllowed, ownCoverUploads } from "@/lib/server/upload-rate-limit";
import { coverFramingSchema } from "./cover-framing";
import {
  MAX_OWN_COVER_BYTES,
  OWN_COVER_PATH,
  ownCoverFolder,
  type OwnCoverPath,
  ownCoverPathSchema,
  ownCoverPublicPath,
  ownCoverStorageKey,
} from "./own-cover-key";
import { squareCover, uprightPhoto } from "./square-cover.server";
import { assertUnlikeSupplierPhotos } from "./supplier-photo-check.server";

const TOO_LARGE = "A foto passa de 10 MB. Escolha uma foto menor.";
/** About a thousand covers per reseller; the ones no listing uses leave first. */
const MAX_TENANT_COVER_BYTES = 500 * 1024 * 1024;
const MAX_TENANT_COVER_FILES = 5_000;

const coverFormSchema = coverFramingSchema.extend({ productId: z.uuid() });

async function readCoverForm(request: Request) {
  // Room for the multipart framing around a photo at the size limit.
  const form = await readFormDataWithin(request, MAX_OWN_COVER_BYTES + 64 * 1024);

  if (form === null) {
    throw validationError(TOO_LARGE);
  }

  const fields = coverFormSchema.safeParse({
    productId: form.get("productId"),
    zoom: form.get("zoom"),
    offsetX: form.get("offsetX"),
    offsetY: form.get("offsetY"),
  });

  if (!fields.success) {
    throw validationError("Não deu para ler o ajuste da foto. Escolha a foto de novo.");
  }

  const file = form.get("file");

  if (!(file instanceof File) || file.size === 0) {
    throw validationError("Escolha uma foto para enviar.");
  }

  if (file.size > MAX_OWN_COVER_BYTES) {
    throw validationError(TOO_LARGE);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  checkProductImageBytes(bytes);
  const { productId, ...framing } = fields.data;
  return { productId, framing, bytes };
}

async function storeCover(tenantId: string, productId: string, bytes: Uint8Array) {
  await makeRoomInImageFolder(
    {
      storage: fileStorage,
      linkedFileNames: async () => {
        const links = await listOwnCoverLinks(database, tenantId, `${OWN_COVER_PATH}/${tenantId}/`);
        return new Set(links.map((link) => fileNameOfLink(link)));
      },
      now: () => new Date(),
    },
    {
      folder: ownCoverFolder(tenantId),
      incomingBytes: bytes.byteLength,
      maxBytes: MAX_TENANT_COVER_BYTES,
      maxFiles: MAX_TENANT_COVER_FILES,
      fullMessage: "O seu espaço de fotos está cheio. Fale com o suporte para liberar mais espaço.",
    },
  );
  const path = { tenantId, fileName: `${productId}_${randomUUID()}.jpg` };
  await fileStorage.put(ownCoverStorageKey(path), bytes);
  return path;
}

/**
 * POST /api/publicacao/foto-propria: multipart "productId", "file" and the framing; answers the
 * stored square cover. Only the reseller's own folder is ever written.
 */
export function handleUploadOwnCover(request: Request) {
  return handleApi("own_cover.upload", async () => {
    assertSameOrigin(request, environment.APP_URL);
    const { tenantId, userId } = await requireTenantRequest(request);
    assertUploadAllowed(ownCoverUploads, userId);
    const { productId, framing, bytes } = await readCoverForm(request);
    const product = await getSellableCatalogProduct(database, productId, tenantId);
    const photo = await uprightPhoto(bytes);
    await assertUnlikeSupplierPhotos(photo.bytes, product.imageUrls, environment.APP_URL);
    const path = await storeCover(tenantId, productId, await squareCover(photo, framing));
    logger.info("own_cover.uploaded", { tenantId, productId });
    return jsonResponse(200, { fileName: path.fileName, src: ownCoverPublicPath(path) });
  });
}

/** Public, because the marketplaces fetch the photo of a listing without a session. */
export function handleGetOwnCover(params: Partial<OwnCoverPath>): Promise<Response> {
  return handleApi("own_cover.get", async () => {
    const path = ownCoverPathSchema.safeParse(params);
    const bytes = path.success ? await fileStorage.get(ownCoverStorageKey(path.data)) : null;

    if (bytes === null) {
      return jsonResponse(404, { error: "Foto não encontrada" });
    }

    return new Response(Buffer.from(bytes), {
      headers: {
        "content-type": "image/jpeg",
        "x-content-type-options": "nosniff",
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  });
}
