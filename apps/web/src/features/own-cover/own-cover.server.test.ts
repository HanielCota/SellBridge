import { AppError } from "@sellbridge/shared/errors";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

const APP_URL = "https://sellbridge.test";
const TENANT = "0b6f7c1e-3f1a-4c55-9a51-6a2f8d2c9e10";
const OTHER_TENANT = "7d1e2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b";
const PRODUCT = "4b0f6d2e-8c1a-4f7e-9a3b-2d5c6e7f8a90";
const OTHER_PRODUCT = "5c1f6d2e-8c1a-4f7e-9a3b-2d5c6e7f8a90";
const SUPPLIER = "6d2f6d2e-8c1a-4f7e-9a3b-2d5c6e7f8a90";
const SUPPLIER_FILE = "8e3f6d2e-8c1a-4f7e-9a3b-2d5c6e7f8a90.jpg";

const files = vi.hoisted(() => new Map<string, Uint8Array>());
const mocks = vi.hoisted(() => ({
  session: vi.fn<() => Promise<{ tenantId: string; userId: string }>>(),
  product: vi.fn<(...input: unknown[]) => Promise<{ id: string; imageUrls: string[] }>>(),
  putOnListing: vi.fn<(...input: unknown[]) => Promise<void>>(),
}));

vi.mock("@sellbridge/database/repositories", () => ({
  getSellableCatalogProduct: mocks.product,
  listOwnCoverLinks: async () => [],
  putOwnCoverOnListing: mocks.putOnListing,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/environment", () => ({ environment: { APP_URL } }));
vi.mock("@/lib/server/storage", () => ({
  fileStorage: {
    put: async (key: string, bytes: Uint8Array) => void files.set(key, bytes),
    get: async (key: string) => files.get(key) ?? null,
    list: async () => [],
    delete: async () => undefined,
    space: async () => ({ freeBytes: 900, totalBytes: 1000 }),
  },
}));
vi.mock("@/lib/server/upload-disk", () => ({ assertUploadDiskHasRoom: async () => undefined }));
vi.mock("@/lib/server/tenant-session", () => ({ requireTenantRequest: mocks.session }));

const { handleGetOwnCover, handleUploadOwnCover } = await import("./own-cover.server");
const { ownCoverLink, putOwnCoverForTenant } = await import("./listing-own-cover.server");

/** A product photo: a coloured shape on a background, so two of them can be told apart. */
async function photo(background: string, left: number): Promise<Buffer> {
  const shape = await sharp({
    create: { width: 300, height: 500, channels: 3, background: "#223355" },
  })
    .png()
    .toBuffer();
  return sharp({ create: { width: 900, height: 700, channels: 3, background } })
    .composite([{ input: shape, left, top: 100 }])
    .jpeg()
    .toBuffer();
}

function upload(bytes: Uint8Array, fields: Record<string, string> = {}, name = "foto.jpg") {
  const form = new FormData();
  const values = { productId: PRODUCT, zoom: "1", offsetX: "0", offsetY: "0", ...fields };
  for (const [key, value] of Object.entries(values)) form.set(key, value);
  form.set("file", new File([Uint8Array.from(bytes)], name));
  return new Request(`${APP_URL}/api/publicacao/foto-propria`, {
    method: "POST",
    headers: { origin: APP_URL },
    body: form,
  });
}

async function refusalOf(response: Response) {
  const body: unknown = await response.json();
  const error = typeof body === "object" && body !== null && "error" in body ? body.error : null;
  return { status: response.status, error };
}

beforeEach(() => {
  files.clear();
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ tenantId: TENANT, userId: crypto.randomUUID() });
  mocks.product.mockResolvedValue({
    id: PRODUCT,
    imageUrls: [`${APP_URL}/api/produtos/imagens/${SUPPLIER}/${SUPPLIER_FILE}`],
  });
});

describe("own cover upload", () => {
  it("stores a square JPEG in the reseller's own folder and serves it back", async () => {
    const response = await handleUploadOwnCover(upload(await photo("#e8c9a0", 100)));

    const body: unknown = await response.json();
    const [[key, stored] = []] = files;
    const fileName = key?.split("/").at(-1);
    expect(response.status).toBe(200);
    expect(key).toMatch(new RegExp(`^own-covers/${TENANT}/${PRODUCT}_[0-9a-f-]{36}\\.jpg$`));
    expect(body).toEqual({ fileName, src: `/api/publicacao/foto-propria/${TENANT}/${fileName}` });
    const { width, height, format } = await sharp(stored).metadata();
    expect({ width, height, format }).toEqual({ width: 900, height: 900, format: "jpeg" });
    const served = await handleGetOwnCover({ tenantId: TENANT, fileName: fileName ?? "" });
    expect(served.headers.get("content-type")).toBe("image/jpeg");
  });

  it("serves the cover of an account made by sign-up, whose id is not a UUID", async () => {
    const tenantId = "znGb72cXj3SLdgG5xgxvvvERzQhQWQZC";
    mocks.session.mockResolvedValue({ tenantId, userId: crypto.randomUUID() });
    await handleUploadOwnCover(upload(await photo("#e8c9a0", 100)));
    const [[key] = []] = files;

    const served = await handleGetOwnCover({ tenantId, fileName: key?.split("/").at(-1) ?? "" });

    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/jpeg");
  });

  it("serves nothing for an account id that leaves the covers folder", async () => {
    const fileName = `${PRODUCT}_9f3f6d2e-8c1a-4f7e-9a3b-2d5c6e7f8a90.jpg`;

    expect((await handleGetOwnCover({ tenantId: "../avatars", fileName })).status).toBe(404);
  });

  it("refuses the supplier's photo, even saved again in another size", async () => {
    const supplierPhoto = await photo("#e8c9a0", 100);
    files.set(`product-images/${SUPPLIER}/${SUPPLIER_FILE}`, supplierPhoto);
    const saved = await sharp(supplierPhoto).resize(780).jpeg({ quality: 60 }).toBuffer();

    const response = await handleUploadOwnCover(upload(saved));

    expect(await refusalOf(response)).toEqual({
      status: 400,
      error:
        "Essa foto é igual à do fornecedor. Escolha outra foto do produto ou use a capa da IA.",
    });
    expect(files.size).toBe(1);
  });

  it("takes another photo of the same product", async () => {
    files.set(`product-images/${SUPPLIER}/${SUPPLIER_FILE}`, await photo("#ffffff", 100));

    const response = await handleUploadOwnCover(upload(await photo("#7a5a3a", 500)));

    expect(response.status).toBe(200);
  });

  it("does not hold the reseller up when the supplier's photo cannot be read", async () => {
    files.set(`product-images/${SUPPLIER}/${SUPPLIER_FILE}`, new Uint8Array([1, 2, 3]));

    const response = await handleUploadOwnCover(upload(await photo("#7a5a3a", 500)));

    expect(response.status).toBe(200);
  });

  it("refuses a photo above 10 MB", async () => {
    const huge = new Uint8Array(10 * 1024 * 1024 + 1);
    huge.set(await photo("#ffffff", 100));

    const response = await handleUploadOwnCover(upload(huge));

    expect(await refusalOf(response)).toEqual({
      status: 400,
      error: "A foto passa de 10 MB. Escolha uma foto menor.",
    });
  });

  it("refuses a file that is not a photo", async () => {
    const response = await handleUploadOwnCover(
      upload(new TextEncoder().encode("%PDF-1.7 fake"), {}, "foto.jpg"),
    );

    expect(await refusalOf(response)).toEqual({
      status: 400,
      error: "Envie uma imagem PNG, JPG ou WEBP",
    });
  });

  it("refuses a product this reseller cannot sell", async () => {
    mocks.product.mockRejectedValue(new AppError("NOT_FOUND", "Produto não encontrado"));

    const response = await handleUploadOwnCover(upload(await photo("#7a5a3a", 500)));

    expect(response.status).toBe(404);
    expect(mocks.product).toHaveBeenCalledWith({}, PRODUCT, TENANT);
    expect(files.size).toBe(0);
  });

  it("refuses a request that comes from another site", async () => {
    const request = upload(await photo("#7a5a3a", 500));
    request.headers.set("origin", "https://evil.test");

    expect((await handleUploadOwnCover(request)).status).toBe(403);
    expect(files.size).toBe(0);
  });
});

describe("own cover on a listing", () => {
  const fileName = `${PRODUCT}_9f3f6d2e-8c1a-4f7e-9a3b-2d5c6e7f8a90.jpg`;

  it("links a cover the reseller sent for the product", async () => {
    files.set(`own-covers/${TENANT}/${fileName}`, new Uint8Array([1]));

    expect(await ownCoverLink(TENANT, PRODUCT, fileName)).toBe(
      `${APP_URL}/api/publicacao/foto-propria/${TENANT}/${fileName}`,
    );
  });

  it.each([
    ["another reseller's cover", OTHER_TENANT, PRODUCT, fileName],
    ["a cover sent for another product", TENANT, OTHER_PRODUCT, fileName],
    ["a path out of the folder", TENANT, PRODUCT, `${PRODUCT}_/../../${OTHER_TENANT}/x.jpg`],
  ])("refuses %s", async (_name, tenantId, productId, file) => {
    files.set(`own-covers/${TENANT}/${fileName}`, new Uint8Array([1]));

    const putting = putOwnCoverForTenant(tenantId, {
      listingId: crypto.randomUUID(),
      productId,
      fileName: file,
    });

    await expect(putting).rejects.toMatchObject({
      userMessage: "Não encontramos a sua foto. Envie a foto de novo.",
    });
    expect(mocks.putOnListing).not.toHaveBeenCalled();
  });
});
