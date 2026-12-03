import {
  assessCustomerHealth,
  type CustomerSignals,
  type OnboardingStep,
} from "@sellbridge/shared/customer-health";
import { conflictError, forbiddenError } from "@sellbridge/shared/errors";
import { staffRoleOf } from "@sellbridge/shared/staff-access";

/** Most resellers one group notice reaches: a bigger group is split by supplier first. */
export const MAX_GROUP_NOTICE_RECIPIENTS = 200;
/** One group notice per team member per minute, so a double click never sends it twice. */
export const GROUP_NOTICE_INTERVAL_MILLISECONDS = 60_000;

export interface NoticeRecipient extends CustomerSignals {
  id: string;
  name: string;
  role: string;
  tenantId: string | null;
}

/** Only an active reseller with a store account can get a notice; never a team account. */
export function canReceiveNotice(customer: NoticeRecipient): boolean {
  if (staffRoleOf(customer.role) !== null) {
    return false;
  }
  if (customer.banned) {
    return false;
  }
  return customer.tenantId !== null && customer.tenantId !== "";
}

/** Throws the reason the team can't open a ticket for this customer, if any. */
export function assertCanReceiveNotice(customer: NoticeRecipient): string {
  if (staffRoleOf(customer.role) !== null) {
    throw forbiddenError("Esta conta é da equipe. Mensagens vão só para revendedores.");
  }
  if (customer.banned) {
    throw conflictError("Esta conta está bloqueada. Desbloqueie antes de mandar uma mensagem.");
  }
  if (customer.tenantId === null || customer.tenantId === "") {
    throw conflictError("Este cliente ainda não criou a loja dele no SellBridge.");
  }
  return customer.tenantId;
}

/** The resellers a group notice reaches: those whose next first step is `step`. */
export function pickNoticeRecipients<Customer extends NoticeRecipient>(
  customers: readonly Customer[],
  step: OnboardingStep,
  now: Date,
): Customer[] {
  return customers.filter(
    (customer) =>
      canReceiveNotice(customer) && assessCustomerHealth(customer, now).nextStep === step,
  );
}

/** Throws when the group is empty or too big to send in one go. */
export function assertGroupSize(count: number): void {
  if (count === 0) {
    throw conflictError("Nenhum revendedor parou nesse passo. Escolha outro passo ou fornecedor.");
  }
  if (count > MAX_GROUP_NOTICE_RECIPIENTS) {
    throw conflictError(
      `São ${count} revendedores; o máximo por envio é ${MAX_GROUP_NOTICE_RECIPIENTS}. Escolha um fornecedor para dividir o grupo.`,
    );
  }
}

/** Throws when this team member sent a group notice less than a minute ago. */
export function assertGroupNoticeAllowed(lastSentAt: Date | null, now: Date): void {
  if (lastSentAt === null) {
    return;
  }
  if (now.getTime() - lastSentAt.getTime() < GROUP_NOTICE_INTERVAL_MILLISECONDS) {
    throw conflictError(
      "Você acabou de enviar uma mensagem em grupo. Espere 1 minuto para enviar outra.",
    );
  }
}
