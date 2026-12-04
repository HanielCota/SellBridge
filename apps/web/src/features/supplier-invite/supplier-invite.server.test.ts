import { beforeEach, describe, expect, it, vi } from "vitest";
import { signSupplierInvite } from "./invite-token";

const SECRET = "test-secret-with-enough-length-for-hmac";
const SUPPLIER_ID = "4f1c7a52-8f0e-4d3b-9a51-2f6b8c0d1e23";
const TWO_HOURS_IN_MS = 2 * 60 * 60 * 1000;

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<unknown>>(),
  claimSupplierForProfile: vi.fn<() => Promise<void>>(),
}));

vi.mock("@/lib/server/database", () => ({ database: {} }));
vi.mock("@/lib/server/environment", () => ({
  environment: { BETTER_AUTH_SECRET: "test-secret-with-enough-length-for-hmac" },
}));
vi.mock("@/lib/server/mailer", () => ({ sendEmail: vi.fn<() => Promise<void>>() }));
vi.mock("@/lib/server/auth", () => ({ auth: { api: { getSession: mocks.getSession } } }));
vi.mock("@/lib/server/membership", () => ({ listMemberships: async () => [] }));
// The team member behind the visits below may still visit: only the hour can end them.
vi.mock("@/lib/server/visiting-staff", () => ({
  findVisitingStaff: async () => ({ role: "admin", banned: false }),
}));
vi.mock("@tanstack/react-start/server", () => ({ getRequestHeaders: () => new Headers() }));
vi.mock("@sellbridge/database/repositories", () => ({
  getSupplierInviteTarget: async () => ({
    name: "Calçados Aurora",
    contactEmail: "pedidos@aurora.test",
    hasPanel: false,
    active: true,
  }),
  findClaimingProfile: async () => ({
    status: "found",
    organizationId: "org-supplier",
    slug: "aurora",
  }),
  claimSupplierForProfile: mocks.claimSupplierForProfile,
  getSupplierShipment: vi.fn<() => Promise<unknown>>(),
}));

const { acceptSupplierInvite, describeSupplierInvite } = await import("./supplier-invite.server");

function inviteToken(): string {
  return signSupplierInvite({ supplierId: SUPPLIER_ID, now: new Date(), secret: SECRET });
}

function visitSession(startedAt: Date) {
  return {
    user: { id: "customer-1", email: "pedidos@aurora.test", emailVerified: true, role: "user" },
    session: { impersonatedBy: "admin-1", createdAt: startedAt, activeOrganizationId: null },
  };
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.claimSupplierForProfile.mockReset();
});

// Regression (architecture review, 04/12/2026): the invite read the session on its own and skipped
// the visit checks, so a visit past its hour could still link a supplier to the customer's account.
describe("supplier invite during a visit to the customer's account", () => {
  it("refuses to accept the invite once the visit is past its hour", async () => {
    mocks.getSession.mockResolvedValue(visitSession(new Date(Date.now() - TWO_HOURS_IN_MS)));

    const accepting = acceptSupplierInvite(inviteToken());

    await expect(accepting).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.claimSupplierForProfile).not.toHaveBeenCalled();
  });

  it("shows the invite as signed out once the visit is past its hour", async () => {
    mocks.getSession.mockResolvedValue(visitSession(new Date(Date.now() - TWO_HOURS_IN_MS)));

    const state = await describeSupplierInvite(inviteToken());

    expect(state.status).toBe("signed_out");
  });

  it("accepts the invite while the visit is still on", async () => {
    mocks.getSession.mockResolvedValue(visitSession(new Date()));

    const accepted = await acceptSupplierInvite(inviteToken());

    expect(accepted).toEqual({ profileSlug: "aurora" });
    expect(mocks.claimSupplierForProfile).toHaveBeenCalledTimes(1);
  });
});
