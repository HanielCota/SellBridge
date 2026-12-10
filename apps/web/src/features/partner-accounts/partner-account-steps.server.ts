import {
  createTicket,
  discardNewStudentAccount,
  findEmailAccountUse,
  findPartnerAccount,
  findSellersByHolderCpf,
  ownedLojaProntaWorkspace,
} from "@sellbridge/database/repositories";
import type { PartnerSupportReason } from "@sellbridge/database/schema";
import { renderNoticeEmail } from "@sellbridge/shared/email-layout";
import { auth, isAdminEmail } from "@/lib/server/auth";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { sendEmail } from "@/lib/server/mailer";
import { createStudentAccountWith } from "./create-student-account.server";
import type { LinkPartnerAccountSteps } from "./link-partner-account.server";
import { withPartnerAccountLock } from "./partner-account-lock.server";
import { saveDecision } from "./partner-account-save.server";
import { requirePartnerSubject, type PartnerCaller } from "./partner-consents.server";

const SUPPORT_SUBJECT = "Compra da Loja Pronta precisa do suporte";

const SUPPORT_BODIES: Record<PartnerSupportReason, string> = {
  loja_pronta_email_in_other_area:
    "Aberto automaticamente pelo SellBridge: uma compra da Loja Pronta usou o e-mail desta conta, que é de fornecedor ou da equipe. Uma conta só serve para uma área, então a conta de revendedora da aluna não foi criada. Fale com ela e combine outro e-mail.",
  loja_pronta_cpf_ambiguous:
    "Aberto automaticamente pelo SellBridge: uma compra da Loja Pronta trouxe um CPF que aparece em mais de uma conta de revendedora. Nenhuma conta foi ligada. Confira com a aluna qual conta é a dela.",
};

async function openSupportTicket(ticket: {
  organizationId: string;
  userId: string;
  reason: PartnerSupportReason;
}): Promise<string> {
  const { ticketId } = await createTicket(database, {
    tenantId: ticket.organizationId,
    userId: ticket.userId,
    category: "account",
    subject: SUPPORT_SUBJECT,
    body: SUPPORT_BODIES[ticket.reason],
    attachments: [],
  });
  return ticketId;
}

async function discardStudentAccount(userId: string) {
  await discardNewStudentAccount(database, userId);
}

/**
 * Creates the student's user with the e-mail already verified (the purchase proved it to Loja
 * Pronta) and no password; the sign-up hook gives her a seller workspace she owns.
 */
async function createStudentAccount(student: { email: string; name: string }) {
  const context = await auth.$context;
  return createStudentAccountWith(student, {
    generateUserId: () => {
      const id = context.generateId({ model: "user" });
      return id === false ? crypto.randomUUID() : id;
    },
    createUser: async (user) => {
      await context.internalAdapter.createUser(
        { ...user, emailVerified: true },
        { method: "admin" },
      );
    },
    findOwnedWorkspace: async (userId) => ownedLojaProntaWorkspace(database, userId),
    discardAccount: discardStudentAccount,
  });
}

async function notifyLinkedByCpf(owner: { userId: string; email: string }) {
  await sendEmail({
    to: owner.email,
    category: "account_access",
    account: { userId: owner.userId, tenantId: null },
    ...renderNoticeEmail(
      {
        subject: "Sua conta SellBridge foi ligada à Loja Pronta",
        preview: "Sua conta foi ligada à sua compra da Loja Pronta.",
        heading: "Conta ligada à Loja Pronta",
        paragraphs: [
          "Sua conta SellBridge foi ligada à sua compra da Loja Pronta.",
          "Se não foi você, fale com o suporte.",
        ],
        footnote: "Você recebeu este e-mail porque o CPF da compra é o mesmo da sua conta.",
      },
      environment.APP_URL,
    ),
  });
}

/** The steps against the database, the sign-up, support and e-mail. */
export function partnerAccountSteps(caller: PartnerCaller): LinkPartnerAccountSteps {
  return {
    withDecisionLock: async (purchase, decide) =>
      withPartnerAccountLock(purchase, async () => {
        await requirePartnerSubject(purchase.subject, caller);
        return decide();
      }),
    findPartnerAccount: async (subject) => findPartnerAccount(database, subject),
    findEmailAccountUse: async (email) => findEmailAccountUse(database, email),
    findSellersByHolderCpf: async (cpf) => findSellersByHolderCpf(database, cpf),
    isAdminEmail,
    openSupportTicket,
    createStudentAccount,
    saveDecision,
    discardStudentAccount,
    notifyLinkedByCpf,
  };
}
