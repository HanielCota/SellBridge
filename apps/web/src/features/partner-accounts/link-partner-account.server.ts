import type {
  EmailAccountUse,
  HolderCpfMatch,
  PartnerAccount,
} from "@sellbridge/database/repositories";
import type { PartnerSupportReason } from "@sellbridge/database/schema";
import { logger } from "@sellbridge/shared/logger";
import { fullNameSchema } from "@sellbridge/shared/schemas";
import type { PartnerAccountEvent } from "./partner-events.server";

/** The student as Loja Pronta sends her at purchase time. */
export interface StudentPurchase {
  subject: string;
  /** Trimmed and lowercased. */
  email: string;
  name: string;
  /**
   * 11 valid digits, or null when Hotmart sent none. Matches existing accounts, and becomes the
   * holder CPF of an account created here.
   */
  cpf: string | null;
  /** The partner key that sent it. */
  developerApiKeyId: string;
}

/** The holder data a new account gets from the purchase, as the onboarding step saves it. */
export interface StudentHolder {
  fullName: string;
  cpf: string;
}

/** What to persist for a first decision, in one transaction. */
export interface PartnerAccountDecision {
  subject: string;
  developerApiKeyId: string;
  account: PartnerAccount;
  supportReason: PartnerSupportReason | null;
  /** The seller workspace to link to the subject; null for `needs_support`. */
  link: { userId: string; organizationId: string } | null;
  event: PartnerAccountEvent;
  /** The owner to tell after a link by CPF. */
  notifyOwner: { userId: string; email: string } | null;
  /** Saved as the holder of a created account; null otherwise or when the purchase lacks it. */
  holder: StudentHolder | null;
}

/** Everything the matching reads or writes, so the rules can be tested without a database. */
export interface LinkPartnerAccountSteps {
  /** Serializes matching and saving for the subject and purchase email. */
  withDecisionLock: <Result>(
    purchase: StudentPurchase,
    decide: () => Promise<Result>,
  ) => Promise<Result>;
  findPartnerAccount: (subject: string) => Promise<PartnerAccount | null>;
  findEmailAccountUse: (email: string) => Promise<EmailAccountUse | null>;
  findSellersByHolderCpf: (cpf: string) => Promise<HolderCpfMatch[]>;
  /** Addresses the sign-up turns into admins: a partner never creates an account with them. */
  isAdminEmail: (email: string) => boolean;
  /** Opens the support ticket and returns its id. */
  openSupportTicket: (ticket: {
    organizationId: string;
    userId: string;
    reason: PartnerSupportReason;
  }) => Promise<string>;
  /** Creates the user (e-mail verified) and the seller workspace she owns. */
  createStudentAccount: (student: {
    email: string;
    name: string;
  }) => Promise<{ userId: string; organizationId: string }>;
  /**
   * Links, stores the decision and enqueues the event in one transaction. Throws the subject
   * conflict when the workspace already belongs to another subject.
   */
  saveDecision: (decision: PartnerAccountDecision) => Promise<PartnerAccount>;
  /** Removes an account `createStudentAccount` made when saving its decision failed. */
  discardStudentAccount: (userId: string) => Promise<void>;
  /** Tells the owner of a workspace linked by CPF; never fails the request. */
  notifyLinkedByCpf: (owner: { userId: string; email: string }) => Promise<void>;
}

/** The answer of POST /accounts: 201 only when the account was created. */
export function partnerAccountStatus(account: { outcome: PartnerAccount["outcome"] }): number {
  return account.outcome === "created" ? 201 : 200;
}

async function decideSupport(
  purchase: StudentPurchase,
  steps: LinkPartnerAccountSteps,
  holder: {
    ticketOn: { organizationId: string | null; userId: string } | null;
    reason: PartnerSupportReason;
  },
): Promise<PartnerAccountDecision> {
  const organizationId = holder.ticketOn?.organizationId ?? null;
  const userId = holder.ticketOn?.userId ?? null;
  const supportTicketId =
    organizationId === null || userId === null
      ? null
      : await steps.openSupportTicket({ organizationId, userId, reason: holder.reason });
  if (supportTicketId === null) {
    // A staff member with no workspace: no ticket can be filed, so the team learns it here.
    logger.warn("partner_accounts.support_without_ticket", { reason: holder.reason });
  }
  return {
    subject: purchase.subject,
    developerApiKeyId: purchase.developerApiKeyId,
    account: {
      outcome: "needs_support",
      organizationId: null,
      supportTicketId,
      ownerConfirmed: false,
    },
    supportReason: holder.reason,
    link: null,
    event: {
      type: "account.needs_support",
      subject: purchase.subject,
      organizationId: null,
      data: { reason: holder.reason, supportTicketId },
    },
    notifyOwner: null,
    holder: null,
  };
}

function decideLink(
  purchase: StudentPurchase,
  link: { userId: string; organizationId: string },
  via: "email" | "cpf",
): PartnerAccountDecision {
  return {
    subject: purchase.subject,
    developerApiKeyId: purchase.developerApiKeyId,
    account: {
      outcome: via === "email" ? "linked_by_email" : "linked_by_cpf",
      organizationId: link.organizationId,
      supportTicketId: null,
      // An existing account opens to the partner only after its owner signs in once.
      ownerConfirmed: false,
    },
    supportReason: null,
    link,
    event: {
      type: "account.linked",
      subject: purchase.subject,
      organizationId: null,
      data: { organizationId: null, via },
    },
    notifyOwner: null,
    holder: null,
  };
}

/** Rules 2 and 3 of the contract: the e-mail already has an account. */
async function decideByEmail(
  purchase: StudentPurchase,
  steps: LinkPartnerAccountSteps,
  use: EmailAccountUse,
): Promise<PartnerAccountDecision> {
  const inOtherArea = use.isStaff || use.supplierOrganizationId !== null;
  if (!inOtherArea && use.sellerOrganizationId !== null) {
    return decideLink(
      purchase,
      { userId: use.userId, organizationId: use.sellerOrganizationId },
      "email",
    );
  }
  // Also a person with this e-mail who owns no seller workspace: a second account cannot exist.
  return decideSupport(purchase, steps, {
    ticketOn: {
      organizationId: use.supplierOrganizationId ?? use.anyOrganizationId,
      userId: use.userId,
    },
    reason: "loja_pronta_email_in_other_area",
  });
}

/** Rule 4: one seller workspace whose billing holder has her CPF. */
async function decideByCpf(
  purchase: StudentPurchase,
  steps: LinkPartnerAccountSteps,
  matches: readonly HolderCpfMatch[],
): Promise<PartnerAccountDecision> {
  const organizations = new Set(matches.map((match) => match.organizationId));
  const [first] = matches;
  if (first === undefined) {
    throw new Error("decideByCpf needs at least one match");
  }
  if (organizations.size > 1) {
    return decideSupport(purchase, steps, {
      ticketOn: { organizationId: first.organizationId, userId: first.ownerUserId },
      reason: "loja_pronta_cpf_ambiguous",
    });
  }
  const linked = decideLink(
    purchase,
    { userId: first.ownerUserId, organizationId: first.organizationId },
    "cpf",
  );
  return { ...linked, notifyOwner: { userId: first.ownerUserId, email: first.ownerEmail } };
}

async function decideCreate(
  purchase: StudentPurchase,
  steps: LinkPartnerAccountSteps,
): Promise<PartnerAccountDecision> {
  const created = await steps.createStudentAccount({ email: purchase.email, name: purchase.name });
  return {
    subject: purchase.subject,
    developerApiKeyId: purchase.developerApiKeyId,
    account: {
      outcome: "created",
      organizationId: created.organizationId,
      supportTicketId: null,
      ownerConfirmed: true,
    },
    supportReason: null,
    link: created,
    event: {
      type: "account.created",
      subject: purchase.subject,
      organizationId: created.organizationId,
      data: { organizationId: created.organizationId },
    },
    notifyOwner: null,
    holder: holderOf(purchase),
  };
}

/** Only a CPF and a full name the onboarding step would accept become the holder. */
function holderOf(purchase: StudentPurchase): StudentHolder | null {
  if (purchase.cpf === null) {
    return null;
  }
  const fullName = fullNameSchema.safeParse(purchase.name);
  if (!fullName.success) {
    return null;
  }
  return { fullName: fullName.data, cpf: purchase.cpf };
}

async function decide(
  purchase: StudentPurchase,
  steps: LinkPartnerAccountSteps,
): Promise<PartnerAccountDecision> {
  const use = await steps.findEmailAccountUse(purchase.email);
  if (use !== null) {
    return decideByEmail(purchase, steps, use);
  }
  if (steps.isAdminEmail(purchase.email)) {
    return decideSupport(purchase, steps, {
      ticketOn: null,
      reason: "loja_pronta_email_in_other_area",
    });
  }
  const matches = purchase.cpf === null ? [] : await steps.findSellersByHolderCpf(purchase.cpf);
  if (matches.length > 0) {
    return decideByCpf(purchase, steps, matches);
  }
  return decideCreate(purchase, steps);
}

/** A created account is all or nothing: when its decision cannot be saved, it is removed. */
async function saveOrDiscard(
  decision: PartnerAccountDecision,
  steps: LinkPartnerAccountSteps,
): Promise<PartnerAccount> {
  if (decision.account.outcome !== "created" || decision.link === null) {
    return steps.saveDecision(decision);
  }
  try {
    return await steps.saveDecision(decision);
  } catch (error) {
    await discardQuietly(steps, decision.link.userId);
    throw error;
  }
}

async function discardQuietly(steps: LinkPartnerAccountSteps, userId: string) {
  try {
    await steps.discardStudentAccount(userId);
  } catch (error) {
    logger.error("partner_accounts.discard_failed", { userId, error });
  }
}

async function notifyQuietly(
  steps: LinkPartnerAccountSteps,
  owner: { userId: string; email: string },
) {
  try {
    await steps.notifyLinkedByCpf(owner);
  } catch (error) {
    logger.error("partner_accounts.cpf_notice_failed", { error });
  }
}

/**
 * Creates or links the seller account of a Loja Pronta student, following the matching order of
 * the contract (docs/marketplaces/loja-pronta-automatic-flow.md, 2.1). A subject decided before
 * gets the same answer again, and nothing new happens.
 */
export async function linkPartnerAccount(
  purchase: StudentPurchase,
  steps: LinkPartnerAccountSteps,
): Promise<PartnerAccount> {
  const { account, notifyOwner } = await steps.withDecisionLock(purchase, async () => {
    const existing = await steps.findPartnerAccount(purchase.subject);
    if (existing !== null) {
      return { account: existing, notifyOwner: null };
    }
    const decision = await decide(purchase, steps);
    const saved = await saveOrDiscard(decision, steps);
    return { account: saved, notifyOwner: decision.notifyOwner };
  });
  if (notifyOwner !== null) {
    await notifyQuietly(steps, notifyOwner);
  }
  return account;
}
