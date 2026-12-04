import { beforeEach, describe, expect, it, vi } from "vitest";

const TWO_HOURS_IN_MS = 2 * 60 * 60 * 1000;
const PHOTO_ID = "8b0d3f5e-2a4c-4e7b-9f61-3c5d7e9a1b24";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<unknown>>(),
  findReturnPhoto: vi.fn<() => Promise<unknown>>(),
  readFile: vi.fn<() => Promise<Uint8Array | null>>(),
}));

vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/environment", () => ({
  environment: { BETTER_AUTH_URL: "https://app.sellbridge.test" },
}));
vi.mock("@/lib/server/storage", () => ({ fileStorage: { get: mocks.readFile } }));
vi.mock("@/lib/server/stock-sync", () => ({ requestStockSync: vi.fn<() => Promise<void>>() }));
vi.mock("@/lib/server/impersonation", () => ({
  recordImpersonatedCall: vi.fn<() => Promise<void>>(),
}));
vi.mock("@/lib/server/auth", () => ({ auth: { api: { getSession: mocks.getSession } } }));
vi.mock("@/lib/server/membership", () => ({
  listMemberships: async () => [{ organizationId: "org-1", slug: "loja-1", kind: "seller" }],
}));
// The team member behind the visits below may still visit: only the hour can end them.
vi.mock("@/lib/server/visiting-staff", () => ({
  findVisitingStaff: async () => ({ role: "admin", banned: false }),
}));
vi.mock("@/features/support/attachments.server", () => ({}));
vi.mock("@/features/support/support.server", () => ({
  dispositionOf: () => "attachment",
  parseId: (value: string | undefined) => value ?? "",
}));
vi.mock("@sellbridge/database/repositories", () => ({ findReturnPhoto: mocks.findReturnPhoto }));

const { handleDownloadReturnPhoto } = await import("./returns.server");

function visitSession(startedAt: Date) {
  return {
    user: { id: "customer-1", role: "user" },
    session: { impersonatedBy: "admin-1", createdAt: startedAt, activeOrganizationId: "org-1" },
  };
}

function photoRequest(): Request {
  return new Request(`https://app.sellbridge.test/api/devolucoes/fotos/${PHOTO_ID}`);
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.readFile.mockReset();
  mocks.readFile.mockResolvedValue(new Uint8Array([1, 2, 3]));
  mocks.findReturnPhoto.mockReset();
  mocks.findReturnPhoto.mockResolvedValue({
    storageKey: "returns/photo.jpg",
    mimeType: "image/jpeg",
    fileName: "photo.jpg",
  });
});

describe("return photo download during a visit to the customer's account", () => {
  it("refuses a visit past its hour without reading the file", async () => {
    mocks.getSession.mockResolvedValue(visitSession(new Date(Date.now() - TWO_HOURS_IN_MS)));

    const response = await handleDownloadReturnPhoto(photoRequest(), PHOTO_ID);

    expect(response.status).toBe(401);
    expect(mocks.readFile).not.toHaveBeenCalled();
  });

  it("serves the photo while the visit is still on", async () => {
    mocks.getSession.mockResolvedValue(visitSession(new Date()));

    const response = await handleDownloadReturnPhoto(photoRequest(), PHOTO_ID);

    expect(response.status).toBe(200);
    expect(mocks.findReturnPhoto).toHaveBeenCalledWith(
      {},
      { photoId: PHOTO_ID, tenantId: "org-1" },
    );
  });
});
