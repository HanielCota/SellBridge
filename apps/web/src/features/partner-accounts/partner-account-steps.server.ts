import {
  createTicket,
  findEmailAccountUse,
  findPartnerAccount,
  findSellersByHolderCpf,
  linkLojaProntaPurchase,
  ownedLojaProntaWorkspace,
  recordPartnerAccount,
} from "@sellbridge/database/repositories";
import type { PartnerSupportReason } from "@sellbridge/database/schema";
import { renderNoticeEmail } from "@sellbridge/shared/email-layout";
import { logger } from "@sellbridge/shared/logger";
import { auth, isAdminEmail } from "@/lib/server/auth";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { sendEmail } from "@/lib/server/mailer";
import { ApiProblemError } from "@/features/public-api/problem";
import type {
  LinkPartnerAccountSteps,
  PartnerAccountDecision,
} from "./link-partner-account.server";
import { enqueuePartnerAccountEvent } from "./partner-events.server";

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

/**
 * Creates the student's user with the e-mail already verified (the purchase proved it to Loja
 * Pronta) and no password; the sign-up hook gives her a seller workspace she owns.
 */
async function createStudentAccount(student: { email: string; name: string }) {
  const context = await auth.$context;
  const created = await context.internalAdapter.createUser(
    { email: student.email, name: student.name, emailVerified: true },
    { method: "admin" },
  );
  const workspace = await ownedLojaProntaWorkspace(database, created.id);
  if (workspace === null) {
    throw new Error("The new student account has no seller workspace");
  }
  logger.info("partner_accounts.student_created", { userId: created.id });
  return { userId: created.id, organizationId: workspace.tenantId };
}

async function saveDecision(decision: PartnerAccountDecision) {
  return database.transaction(async (transaction) => {
    if (decision.link !== null) {
      const linked = await linkLojaProntaPurchase(transaction, {
        subject: decision.subject,
        userId: decision.link.userId,
        tenantId: decision.link.organizationId,
      });
      if (!linked) {
        throw new ApiProblemError({
          status: 409,
          code: "subject_conflict",
          detail: "Esta conta do SellBridge já está ligada a outra compra da Loja Pronta.",
        });
      }
    }
    const saved = await recordPartnerAccount(transaction, {
      subject: decision.subject,
      ...decision.account,
      supportReason: decision.supportReason,
      developerApiKeyId: decision.developerApiKeyId,
    });
    await enqueuePartnerAccountEvent(transaction, decision.event);
    return saved;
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
export function partnerAccountSteps(): LinkPartnerAccountSteps {
  return {
    findPartnerAccount: async (subject) => findPartnerAccount(database, subject),
    findEmailAccountUse: async (email) => findEmailAccountUse(database, email),
    findSellersByHolderCpf: async (cpf) => findSellersByHolderCpf(database, cpf),
    isAdminEmail,
    openSupportTicket,
    createStudentAccount,
    saveDecision,
    notifyLinkedByCpf,
  };
}
