import { randomUUID } from "node:crypto";
import { getSupplierBrand, setSupplierBrandLogo } from "@sellbridge/database/repositories";
import { validationError } from "@sellbridge/shared/errors";
import { readFormDataWithin } from "@sellbridge/shared/http-body";
import { logger } from "@sellbridge/shared/logger";
import { checkProductImageBytes } from "@/features/supplier-panel/catalog/product-image-check";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { assertSameOrigin, handleApi, jsonResponse } from "@/lib/server/http";
import { fileStorage } from "@/lib/server/storage";
import { assertSupplierProfile } from "@/lib/server/supplier-panel-access";
import { requireTenantRequest } from "@/lib/server/tenant-session";
import { assertUploadAllowed, productImageUploads } from "@/lib/server/upload-rate-limit";
import {
  BRAND_LOGO_TYPES,
  MAX_BRAND_LOGO_BYTES,
  brandLogoPathSchema,
  brandLogoStorageKey,
  brandLogoUrl,
  ownBrandLogoStorageKey,
} from "./brand-logo-key";

const TOO_LARGE = "O logo deve ter no máximo 5 MB. Envie um arquivo menor.";

async function readBrandLogo(request: Request) {
  // Room for the multipart framing around a logo at the size limit.
  const form = await readFormDataWithin(request, MAX_BRAND_LOGO_BYTES + 64 * 1024);
  if (form === null) {
    throw validationError(TOO_LARGE);
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    throw validationError("Escolha uma imagem para enviar.");
  }
  if (file.size > MAX_BRAND_LOGO_BYTES) {
    throw validationError(TOO_LARGE);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { bytes, type: checkProductImageBytes(bytes) };
}

/** The supplier comes from the signed-in profile only, never from the request body. */
async function requireOwnSupplier(request: Request) {
  assertSameOrigin(request, environment.APP_URL);
  const session = await requireTenantRequest(request);
  assertSupplierProfile(session.profileKind);
  const brand = await getSupplierBrand(database, session.tenantId);
  if (brand === null) {
    throw validationError("Cadastre a marca antes de enviar o logo.");
  }
  return { session, supplierId: brand.id };
}

async function replaceLogo(organizationId: string, logoUrl: string | null) {
  const { supplierId, previousLogoUrl } = await setSupplierBrandLogo(database, {
    organizationId,
    logoUrl,
  });
  const previousKey = ownBrandLogoStorageKey(previousLogoUrl, environment.APP_URL, supplierId);
  if (previousKey === null || previousLogoUrl === logoUrl) {
    return;
  }
  // The new logo is already saved: a leftover old file must not turn this into an error.
  try {
    await fileStorage.delete(previousKey);
  } catch (error) {
    logger.warn("supplier_panel.brand_logo_previous_delete_failed", { supplierId, error });
  }
}

/** POST /api/fornecedor/marca/logo: multipart "file"; replaces the profile's own brand logo. */
export function handleUploadBrandLogo(request: Request) {
  return handleApi("supplier_panel.upload_brand_logo", async () => {
    const { session, supplierId } = await requireOwnSupplier(request);
    assertUploadAllowed(productImageUploads, session.userId);
    const { bytes, type } = await readBrandLogo(request);
    const path = { supplierId, fileName: `${randomUUID()}.${BRAND_LOGO_TYPES[type]}` };
    await fileStorage.put(brandLogoStorageKey(path), bytes);
    const logoUrl = brandLogoUrl(environment.APP_URL, path);
    await replaceLogo(session.tenantId, logoUrl);
    logger.info("supplier_panel.brand_logo_uploaded", { supplierId, bytes: bytes.byteLength });
    return jsonResponse(200, { logoUrl });
  });
}

/** DELETE /api/fornecedor/marca/logo: back to the brand's initials. */
export function handleDeleteBrandLogo(request: Request) {
  return handleApi("supplier_panel.delete_brand_logo", async () => {
    const { session, supplierId } = await requireOwnSupplier(request);
    await replaceLogo(session.tenantId, null);
    logger.info("supplier_panel.brand_logo_removed", { supplierId });
    return jsonResponse(200, { logoUrl: null });
  });
}

/**
 * GET /api/marcas/logos/:supplierId/:fileName: public, like the product photos, because the
 * logo is part of the brand's public card in the catalog.
 */
export function handleGetBrandLogo(params: {
  supplierId?: string;
  fileName?: string;
}): Promise<Response> {
  return handleApi("supplier_panel.get_brand_logo", async () => {
    const parsed = brandLogoPathSchema.safeParse(params);
    if (!parsed.success) {
      return jsonResponse(404, { error: "Logo não encontrado" });
    }
    const bytes = await fileStorage.get(brandLogoStorageKey(parsed.data));
    if (bytes === null) {
      return jsonResponse(404, { error: "Logo não encontrado" });
    }
    const extension = parsed.data.fileName.split(".").at(-1);
    const type = Object.entries(BRAND_LOGO_TYPES).find(([, value]) => value === extension)?.[0];
    return new Response(Buffer.from(bytes), {
      headers: {
        "content-type": type ?? "application/octet-stream",
        "x-content-type-options": "nosniff",
        // Every upload gets a new file name, so the link never changes content.
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  });
}
