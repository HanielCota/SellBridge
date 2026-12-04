import { beforeEach, describe, expect, it, vi } from "vitest";

const TWO_HOURS_IN_MS = 2 * 60 * 60 * 1000;
const ATTACHMENT_ID = "3a7c1e9b-5d2f-4b8a-8c6e-0f4d2b6a9e17";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<unknown>>(),
  findProfileAttachment: vi.fn<() => Promise<unknown>>(),
  readFile: vi.fn<() => Promise<Uint8Array | null>>(),
}));

vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/environment", () => ({
  environment: { APP_URL: "https://app.sellbridge.test" },
}));
vi.mock("@/lib/server/storage", () => ({ fileStorage: { get: mocks.readFile } }));
vi.mock("@/features/billing/billing.server", () => ({ hasPrioritySupport: async () => false }));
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
vi.mock("@/features/supplier-support/conversation-attachments.server", () => ({
  findProfileAttachment: mocks.findProfileAttachment,
}));
vi.mock("@sellbridge/database/repositories", () => ({
  getAttachment: vi.fn<() => Promise<null>>(),
}));

const { handleDownloadAttachment } = await import("./support.server");

function visitSession(startedAt: Date) {
  return {
    user: { id: "customer-1", role: "user" },
    session: { impersonatedBy: "admin-1", createdAt: startedAt, activeOrganizationId: "org-1" },
  };
}

function attachmentRequest(): Request {
  return new Request(`https://app.sellbridge.test/api/suporte/anexos/${ATTACHMENT_ID}`);
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.readFile.mockReset();
  mocks.readFile.mockResolvedValue(new Uint8Array([1, 2, 3]));
  mocks.findProfileAttachment.mockReset();
  mocks.findProfileAttachment.mockResolvedValue({
    storageKey: "support/file.pdf",
    mimeType: "application/pdf",
    fileName: "file.pdf",
  });
});

describe("support attachment download during a visit to the customer's account", () => {
  it("refuses a visit past its hour without reading the file", async () => {
    mocks.getSession.mockResolvedValue(visitSession(new Date(Date.now() - TWO_HOURS_IN_MS)));

    const response = await handleDownloadAttachment(attachmentRequest(), ATTACHMENT_ID);

    expect(response.status).toBe(401);
    expect(mocks.readFile).not.toHaveBeenCalled();
  });

  it("serves the attachment while the visit is still on", async () => {
    mocks.getSession.mockResolvedValue(visitSession(new Date()));

    const response = await handleDownloadAttachment(attachmentRequest(), ATTACHMENT_ID);

    expect(response.status).toBe(200);
    expect(mocks.findProfileAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: "org-1", userId: "customer-1" }),
      ATTACHMENT_ID,
    );
  });
});
