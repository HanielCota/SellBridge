import type {
  EmailAccountUse,
  HolderCpfMatch,
  PartnerAccount,
} from "@sellbridge/database/repositories";
import { describe, expect, it, vi } from "vitest";
import { ApiProblemError } from "@/features/public-api/problem";
import {
  type LinkPartnerAccountSteps,
  linkPartnerAccount,
  type PartnerAccountDecision,
  partnerAccountStatus,
  type StudentPurchase,
} from "./link-partner-account.server";

vi.mock("@sellbridge/shared/logger", () => ({
  logger: { info: vi.fn<() => void>(), warn: vi.fn<() => void>(), error: vi.fn<() => void>() },
}));

const PURCHASE: StudentPurchase = {
  subject: "lp_user_1",
  email: "aluna@example.com",
  name: "Maria Silva",
  cpf: "52998224725",
  developerApiKeyId: "key-1",
};

function emailUse(overrides: Partial<EmailAccountUse>): EmailAccountUse {
  return {
    userId: "user-existing",
    isStaff: false,
    supplierOrganizationId: null,
    sellerOrganizationId: null,
    anyOrganizationId: null,
    ...overrides,
  };
}

function cpfMatch(organizationId: string): HolderCpfMatch {
  return { organizationId, ownerUserId: `owner-of-${organizationId}`, ownerEmail: "antiga@x.com" };
}

function fakeSteps(world: {
  existing?: PartnerAccount;
  use?: EmailAccountUse;
  cpfMatches?: HolderCpfMatch[];
  saveFails?: Error;
}) {
  const saved: PartnerAccountDecision[] = [];
  const steps = {
    findPartnerAccount: vi.fn<LinkPartnerAccountSteps["findPartnerAccount"]>(
      async () => world.existing ?? null,
    ),
    findEmailAccountUse: vi.fn<LinkPartnerAccountSteps["findEmailAccountUse"]>(
      async () => world.use ?? null,
    ),
    findSellersByHolderCpf: vi.fn<LinkPartnerAccountSteps["findSellersByHolderCpf"]>(
      async () => world.cpfMatches ?? [],
    ),
    isAdminEmail: vi.fn<LinkPartnerAccountSteps["isAdminEmail"]>(
      (email) => email === "dona@sellbridge.test",
    ),
    openSupportTicket: vi.fn<LinkPartnerAccountSteps["openSupportTicket"]>(async () => "ticket-1"),
    createStudentAccount: vi.fn<LinkPartnerAccountSteps["createStudentAccount"]>(async () => ({
      userId: "user-new",
      organizationId: "org-new",
    })),
    saveDecision: vi.fn<LinkPartnerAccountSteps["saveDecision"]>(async (decision) => {
      if (world.saveFails !== undefined) {
        throw world.saveFails;
      }
      saved.push(decision);
      return decision.account;
    }),
    discardStudentAccount: vi.fn<LinkPartnerAccountSteps["discardStudentAccount"]>(
      async () => undefined,
    ),
    notifyLinkedByCpf: vi.fn<LinkPartnerAccountSteps["notifyLinkedByCpf"]>(async () => undefined),
    pause: vi.fn<LinkPartnerAccountSteps["pause"]>(async () => undefined),
  };
  return { steps, saved };
}

describe("linkPartnerAccount", () => {
  it("answers a subject decided before with the stored outcome and does nothing else", async () => {
    const existing: PartnerAccount = {
      outcome: "linked_by_email",
      organizationId: "org-1",
      supportTicketId: null,
      ownerConfirmed: true,
    };
    const { steps } = fakeSteps({ existing });

    const account = await linkPartnerAccount(PURCHASE, steps);

    expect(account).toEqual(existing);
    expect(steps.saveDecision).not.toHaveBeenCalled();
    expect(steps.createStudentAccount).not.toHaveBeenCalled();
  });

  it("sends a supplier e-mail to support with a ticket on the supplier workspace", async () => {
    const { steps, saved } = fakeSteps({
      use: emailUse({ supplierOrganizationId: "org-supplier", anyOrganizationId: "org-supplier" }),
    });

    const account = await linkPartnerAccount(PURCHASE, steps);

    expect(account).toEqual({
      outcome: "needs_support",
      organizationId: null,
      supportTicketId: "ticket-1",
      ownerConfirmed: false,
    });
    expect(steps.openSupportTicket).toHaveBeenCalledWith({
      organizationId: "org-supplier",
      userId: "user-existing",
      reason: "loja_pronta_email_in_other_area",
    });
    expect(saved[0]?.link).toBeNull();
    expect(saved[0]?.event).toMatchObject({
      type: "account.needs_support",
      data: { reason: "loja_pronta_email_in_other_area", supportTicketId: "ticket-1" },
    });
  });

  it("sends a supplier who also owns a seller workspace to support instead of linking", async () => {
    const { steps } = fakeSteps({
      use: emailUse({ supplierOrganizationId: "org-supplier", sellerOrganizationId: "org-seller" }),
    });

    const account = await linkPartnerAccount(PURCHASE, steps);

    expect(account.outcome).toBe("needs_support");
  });

  it("sends a staff e-mail with no workspace to support without a ticket", async () => {
    const { steps } = fakeSteps({ use: emailUse({ isStaff: true }) });

    const account = await linkPartnerAccount(PURCHASE, steps);

    expect(account).toEqual({
      outcome: "needs_support",
      organizationId: null,
      supportTicketId: null,
      ownerConfirmed: false,
    });
    expect(steps.openSupportTicket).not.toHaveBeenCalled();
  });

  it("links the seller workspace that already has the e-mail", async () => {
    const { steps, saved } = fakeSteps({ use: emailUse({ sellerOrganizationId: "org-seller" }) });

    const account = await linkPartnerAccount(PURCHASE, steps);

    expect(account).toEqual({
      outcome: "linked_by_email",
      organizationId: "org-seller",
      supportTicketId: null,
      ownerConfirmed: false,
    });
    expect(saved[0]?.link).toEqual({ userId: "user-existing", organizationId: "org-seller" });
    expect(saved[0]?.event).toMatchObject({
      type: "account.linked",
      organizationId: null,
      data: { organizationId: null, via: "email" },
    });
    expect(steps.findSellersByHolderCpf).not.toHaveBeenCalled();
    expect(steps.createStudentAccount).not.toHaveBeenCalled();
  });

  it("links the one seller workspace whose holder has the CPF and tells its owner", async () => {
    const { steps, saved } = fakeSteps({ cpfMatches: [cpfMatch("org-cpf")] });

    const account = await linkPartnerAccount(PURCHASE, steps);

    expect(account.outcome).toBe("linked_by_cpf");
    expect(account.ownerConfirmed).toBe(false);
    expect(saved[0]?.event).toMatchObject({
      type: "account.linked",
      organizationId: null,
      data: { organizationId: null, via: "cpf" },
    });
    expect(steps.notifyLinkedByCpf).toHaveBeenCalledWith({
      userId: "owner-of-org-cpf",
      email: "antiga@x.com",
    });
    expect(steps.createStudentAccount).not.toHaveBeenCalled();
  });

  it("keeps the link when the notice to the old owner fails", async () => {
    const { steps } = fakeSteps({ cpfMatches: [cpfMatch("org-cpf")] });
    steps.notifyLinkedByCpf.mockRejectedValueOnce(new Error("mail down"));

    const account = await linkPartnerAccount(PURCHASE, steps);

    expect(account.outcome).toBe("linked_by_cpf");
  });

  it("sends a CPF found in two seller workspaces to support", async () => {
    const { steps } = fakeSteps({ cpfMatches: [cpfMatch("org-a"), cpfMatch("org-b")] });

    const account = await linkPartnerAccount(PURCHASE, steps);

    expect(account.outcome).toBe("needs_support");
    expect(steps.openSupportTicket).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "loja_pronta_cpf_ambiguous" }),
    );
    expect(steps.notifyLinkedByCpf).not.toHaveBeenCalled();
  });

  it("creates the account when neither the e-mail nor the CPF is known", async () => {
    const { steps, saved } = fakeSteps({});

    const account = await linkPartnerAccount(PURCHASE, steps);

    expect(account).toEqual({
      outcome: "created",
      organizationId: "org-new",
      supportTicketId: null,
      ownerConfirmed: true,
    });
    expect(steps.createStudentAccount).toHaveBeenCalledWith({
      email: "aluna@example.com",
      name: "Maria Silva",
    });
    expect(saved[0]).toMatchObject({
      link: { userId: "user-new", organizationId: "org-new" },
      developerApiKeyId: "key-1",
      event: { type: "account.created", data: { organizationId: "org-new" } },
    });
  });

  it("gives a created account the purchase name and CPF as its holder", async () => {
    const { steps, saved } = fakeSteps({});

    await linkPartnerAccount(PURCHASE, steps);

    expect(saved[0]?.holder).toEqual({ fullName: "Maria Silva", cpf: "52998224725" });
  });

  it("leaves the holder for onboarding when the name lacks a surname", async () => {
    const { steps, saved } = fakeSteps({});

    await linkPartnerAccount({ ...PURCHASE, name: "Maria" }, steps);

    expect(saved[0]?.holder).toBeNull();
  });

  it("removes the created account when its decision cannot be saved", async () => {
    const failure = new Error("database down");
    const { steps } = fakeSteps({ saveFails: failure });

    const attempt = linkPartnerAccount(PURCHASE, steps);

    await expect(attempt).rejects.toBe(failure);
    expect(steps.discardStudentAccount).toHaveBeenCalledWith("user-new");
  });

  it("never removes an existing account when linking it fails", async () => {
    const { steps } = fakeSteps({
      use: emailUse({ sellerOrganizationId: "org-old" }),
      saveFails: new Error("database down"),
    });

    await expect(linkPartnerAccount(PURCHASE, steps)).rejects.toThrow("database down");

    expect(steps.discardStudentAccount).not.toHaveBeenCalled();
  });

  it("never creates an account with an admin address and sends it to support", async () => {
    const { steps } = fakeSteps({});

    const account = await linkPartnerAccount({ ...PURCHASE, email: "dona@sellbridge.test" }, steps);

    expect(account).toEqual({
      outcome: "needs_support",
      organizationId: null,
      supportTicketId: null,
      ownerConfirmed: false,
    });
    expect(steps.createStudentAccount).not.toHaveBeenCalled();
  });

  it("does not look up a CPF that was not sent", async () => {
    const { steps } = fakeSteps({});

    await linkPartnerAccount({ ...PURCHASE, cpf: null }, steps);

    expect(steps.findSellersByHolderCpf).not.toHaveBeenCalled();
  });

  it("gives concurrent requests for the same student the account the first one created", async () => {
    const { steps } = fakeSteps({});
    let decided: PartnerAccount | null = null;
    let created = false;
    steps.findPartnerAccount.mockImplementation(async () => decided);
    steps.createStudentAccount.mockImplementation(async () => {
      if (created) {
        throw new Error("duplicate key value violates unique constraint");
      }
      created = true;
      return { userId: "user-new", organizationId: "org-new" };
    });
    steps.saveDecision.mockImplementation(async (decision) => {
      await new Promise((resolve) => setTimeout(resolve, 15));
      decided = decision.account;
      return decision.account;
    });
    steps.pause.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    const accounts = await Promise.all([
      linkPartnerAccount(PURCHASE, steps),
      linkPartnerAccount(PURCHASE, steps),
      linkPartnerAccount(PURCHASE, steps),
    ]);

    expect(accounts).toEqual([
      {
        outcome: "created",
        organizationId: "org-new",
        supportTicketId: null,
        ownerConfirmed: true,
      },
      {
        outcome: "created",
        organizationId: "org-new",
        supportTicketId: null,
        ownerConfirmed: true,
      },
      {
        outcome: "created",
        organizationId: "org-new",
        supportTicketId: null,
        ownerConfirmed: true,
      },
    ]);
    expect(steps.saveDecision).toHaveBeenCalledTimes(1);
  });

  it("answers a deliberate refusal at once when no other request decided the student", async () => {
    const conflict = new ApiProblemError({
      status: 409,
      code: "subject_conflict",
      detail: "Esta conta do SellBridge já está ligada a outra compra da Loja Pronta.",
    });
    const { steps } = fakeSteps({
      use: emailUse({ sellerOrganizationId: "org-seller" }),
      saveFails: conflict,
    });

    await expect(linkPartnerAccount(PURCHASE, steps)).rejects.toBe(conflict);

    expect(steps.pause).not.toHaveBeenCalled();
  });

  it("lets a subject conflict from saving reach the caller", async () => {
    const conflict = new Error("subject_conflict");
    const { steps } = fakeSteps({
      use: emailUse({ sellerOrganizationId: "org-seller" }),
      saveFails: conflict,
    });

    const attempt = linkPartnerAccount(PURCHASE, steps);

    await expect(attempt).rejects.toBe(conflict);
  });
});

describe("partnerAccountStatus", () => {
  it("answers 201 only for a created account", () => {
    expect(partnerAccountStatus({ outcome: "created" })).toBe(201);
    expect(partnerAccountStatus({ outcome: "linked_by_cpf" })).toBe(200);
    expect(partnerAccountStatus({ outcome: "needs_support" })).toBe(200);
  });
});
