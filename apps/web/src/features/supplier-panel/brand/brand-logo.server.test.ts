import { beforeEach, describe, expect, it, vi } from "vitest";

const APP_URL = "https://sellbridge.test";
const OWN_SUPPLIER = "0b6f7c1e-3f1a-4c55-9a51-6a2f8d2c9e10";
const OTHER_SUPPLIER = "7d1e2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b";

interface SessionShape {
  tenantId: string;
  userId: string;
  profileKind: "seller" | "supplier";
}

const mocks = vi.hoisted(() => ({
  put: vi.fn<(key: string, bytes: Uint8Array) => Promise<void>>(),
  remove: vi.fn<(key: string) => Promise<void>>(),
  session: vi.fn<() => Promise<SessionShape>>(),
  getSupplierBrand: vi.fn<(database: unknown, organizationId: string) => Promise<unknown>>(),
  setSupplierBrandLogo:
    vi.fn<
      (
        database: unknown,
        input: { organizationId: string; logoUrl: string | null },
      ) => Promise<{ supplierId: string; previousLogoUrl: string | null }>
    >(),
}));

vi.mock("@sellbridge/database/repositories", () => ({
  getSupplierBrand: mocks.getSupplierBrand,
  setSupplierBrandLogo: mocks.setSupplierBrandLogo,
}));
vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/environment", () => ({ environment: { APP_URL } }));
vi.mock("@/lib/server/storage", () => ({
  fileStorage: { put: mocks.put, delete: mocks.remove, get: vi.fn<() => Promise<null>>() },
}));
vi.mock("@/lib/server/tenant-session", () => ({ requireTenantRequest: mocks.session }));

const { handleDeleteBrandLogo, handleGetBrandLogo, handleUploadBrandLogo } =
  await import("./brand-logo.server");

/** A 1×1 PNG: the smallest file the image checks accept. */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (character) => character.charCodeAt(0),
);

function upload(file: File, extra: Record<string, string> = {}): Request {
  const form = new FormData();
  form.set("file", file);
  for (const [name, value] of Object.entries(extra)) form.set(name, value);
  return new Request(`${APP_URL}/api/fornecedor/marca/logo`, {
    method: "POST",
    headers: { origin: APP_URL },
    body: form,
  });
}

async function errorOf(response: Response): Promise<string> {
  const body: unknown = await response.json();
  return typeof body === "object" && body !== null && "error" in body ? String(body.error) : "";
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.put.mockResolvedValue(undefined);
  mocks.remove.mockResolvedValue(undefined);
  mocks.session.mockResolvedValue({
    tenantId: "own-profile",
    userId: `user-${crypto.randomUUID()}`,
    profileKind: "supplier",
  });
  mocks.getSupplierBrand.mockResolvedValue({ id: OWN_SUPPLIER, logoUrl: null });
  mocks.setSupplierBrandLogo.mockResolvedValue({ supplierId: OWN_SUPPLIER, previousLogoUrl: null });
});

describe("brand logo upload", () => {
  it("stores a PNG in the profile's own supplier folder and saves its link", async () => {
    const response = await handleUploadBrandLogo(upload(new File([PNG], "logo.png")));

    expect(response.status).toBe(200);
    const [key] = mocks.put.mock.calls[0] ?? [];
    expect(key).toMatch(new RegExp(`^supplier-logos/${OWN_SUPPLIER}/[0-9a-f-]{36}\\.png$`));
    expect(mocks.setSupplierBrandLogo).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ organizationId: "own-profile" }),
    );
  });

  it("refuses a file that is not a PNG, JPG or WebP image", async () => {
    const pdf = new File([new TextEncoder().encode("%PDF-1.7 fake")], "logo.png");

    const response = await handleUploadBrandLogo(upload(pdf));

    expect(response.status).toBe(400);
    expect(await errorOf(response)).toBe("Envie uma imagem PNG, JPG ou WEBP");
    expect(mocks.put).not.toHaveBeenCalled();
    expect(mocks.setSupplierBrandLogo).not.toHaveBeenCalled();
  });

  it("refuses a logo above 5 MB", async () => {
    const huge = new File([PNG, new Uint8Array(5 * 1024 * 1024)], "logo.png");

    const response = await handleUploadBrandLogo(upload(huge));

    expect(response.status).toBe(400);
    expect(await errorOf(response)).toBe("O logo deve ter no máximo 5 MB. Envie um arquivo menor.");
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it("ignores a supplier id in the form and keeps the logo on the signed-in profile's brand", async () => {
    const response = await handleUploadBrandLogo(
      upload(new File([PNG], "logo.png"), { supplierId: OTHER_SUPPLIER }),
    );

    expect(response.status).toBe(200);
    const [key] = mocks.put.mock.calls[0] ?? [];
    expect(key).not.toContain(OTHER_SUPPLIER);
    expect(mocks.getSupplierBrand).toHaveBeenCalledWith({}, "own-profile");
  });

  it("refuses a seller profile", async () => {
    mocks.session.mockResolvedValue({ tenantId: "store", userId: "seller", profileKind: "seller" });

    const response = await handleUploadBrandLogo(upload(new File([PNG], "logo.png")));

    expect(response.status).toBe(403);
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it("deletes the logo it replaces, but never a file in another supplier's folder", async () => {
    mocks.setSupplierBrandLogo.mockResolvedValue({
      supplierId: OWN_SUPPLIER,
      previousLogoUrl: `${APP_URL}/api/marcas/logos/${OTHER_SUPPLIER}/${crypto.randomUUID()}.png`,
    });

    await handleDeleteBrandLogo(
      new Request(`${APP_URL}/api/fornecedor/marca/logo`, {
        method: "DELETE",
        headers: { origin: APP_URL },
      }),
    );

    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("answers with the new logo even when the old file cannot be deleted", async () => {
    const previousKey = `supplier-logos/${OWN_SUPPLIER}/${crypto.randomUUID()}.png`;
    mocks.setSupplierBrandLogo.mockResolvedValue({
      supplierId: OWN_SUPPLIER,
      previousLogoUrl: `${APP_URL}/api/marcas/logos/${previousKey.slice("supplier-logos/".length)}`,
    });
    mocks.remove.mockRejectedValue(new Error("storage unavailable"));

    const response = await handleUploadBrandLogo(upload(new File([PNG], "logo.png")));

    expect(response.status).toBe(200);
    expect(mocks.remove).toHaveBeenCalledWith(previousKey);
  });
});

describe("brand logo link", () => {
  const FILE = "1f0e2d3c-4b5a-4968-8776-655443322110.png";

  it.each([
    { supplierId: "..", fileName: FILE },
    { supplierId: OWN_SUPPLIER, fileName: "../../avatars/user-1/photo.png" },
    { supplierId: OWN_SUPPLIER, fileName: "..%2F..%2Fsecret.png" },
    { supplierId: OWN_SUPPLIER, fileName: `${FILE}/../other.png` },
    { supplierId: `${OWN_SUPPLIER}/..`, fileName: FILE },
    { supplierId: OWN_SUPPLIER, fileName: "1f0e2d3c-4b5a-4968-8776-655443322110.svg" },
  ])("answers 404 without reading storage for $supplierId / $fileName", async (params) => {
    const read = vi.fn<(key: string) => Promise<Uint8Array | null>>();
    const { fileStorage } = await import("@/lib/server/storage");
    vi.spyOn(fileStorage, "get").mockImplementation(read);

    const response = await handleGetBrandLogo(params);

    expect(response.status).toBe(404);
    expect(read).not.toHaveBeenCalled();
  });

  it("serves a stored logo from the supplier's logo folder as an image", async () => {
    const read = vi.fn<(key: string) => Promise<Uint8Array | null>>().mockResolvedValue(PNG);
    const { fileStorage } = await import("@/lib/server/storage");
    vi.spyOn(fileStorage, "get").mockImplementation(read);

    const response = await handleGetBrandLogo({ supplierId: OWN_SUPPLIER, fileName: FILE });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(read).toHaveBeenCalledWith(`supplier-logos/${OWN_SUPPLIER}/${FILE}`);
  });
});
