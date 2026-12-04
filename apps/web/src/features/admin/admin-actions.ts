import type { AdminEventDetails } from "@sellbridge/database/repositories";
import {
  CUSTOMER_ISSUE_KINDS,
  CUSTOMER_ROLE_LABELS,
  CUSTOMER_ROLES,
} from "@sellbridge/shared/schemas";
import { billingPlan, isBillingPlanId } from "@sellbridge/shared/billing";
import { lastDayOf } from "@/features/billing/billing-notice";
import { ISSUE_KIND_LABELS } from "./issue-copy";

/** Everything an admin can do to a customer's account that lands in its timeline. */
export const ADMIN_ACTIONS = [
  "impersonated",
  "impersonation_ended",
  "acted_as_customer",
  "email_changed",
  "email_confirmed_by_team",
  "profile_updated",
  "role_changed",
  "ban_changed",
  "sessions_revoked",
  "password_reset_sent",
  "onboarding_reminder_sent",
  "team_ticket_opened",
  "group_notice_sent",
  "region_updated",
  "store_supplier_changed",
  "store_supplier_added",
  "store_supplier_removed",
  "store_disconnected",
  "store_buyer_address_released",
  "issue_assigned",
  "issue_released",
  "issue_snoozed",
  "issue_unsnoozed",
  "team_invited",
  "contact_blocked",
  "courtesy_granted",
  "courtesy_changed",
  "courtesy_revoked",
] as const;
export type AdminAction = (typeof ADMIN_ACTIONS)[number];

function isAdminAction(action: string): action is AdminAction {
  return ADMIN_ACTIONS.some((known) => known === action);
}

const CONTACT_KIND_LABELS: Readonly<Record<string, string>> = {
  phone: "telefone",
  email: "e-mail",
  link: "link de contato",
  social: "rede social",
};

/** "telefone e e-mail", from the comma list the blocked-contact audit stores. */
export function contactKindsLabel(details: AdminEventDetails | null): string {
  const kinds = typeof details?.kinds === "string" ? details.kinds.split(",") : [];
  const labels = kinds.flatMap((kind) => {
    const label = CONTACT_KIND_LABELS[kind];
    return label === undefined ? [] : [label];
  });
  if (labels.length === 0) {
    return "um contato";
  }
  return new Intl.ListFormat("pt-BR", { type: "conjunction" }).format(labels);
}

function issueLabel(details: AdminEventDetails | null): string {
  const issue = details?.issue;
  const kind = CUSTOMER_ISSUE_KINDS.find((known) => known === issue);
  return kind ? ISSUE_KIND_LABELS[kind].toLowerCase() : "pendência";
}

/**
 * What an admin did inside the customer's account, by server function (see
 * `lib/server/impersonation.ts`). Anything not listed reads as a generic change.
 */
export const IMPERSONATED_ACTION_COPY: Readonly<Record<string, string>> = {
  forwardOrderFn: "encaminhou um pedido",
  restartOwnShipmentFn: "retomou a preparação do próprio envio",
  reforwardShipmentFn: "reencaminhou um envio",
  updateShipmentFn: "atualizou um envio",
  rotateSupplierLinkFn: "gerou um novo link do fornecedor",
  revokeSupplierLinkFn: "cancelou o link do fornecedor",
  refreshMarketplaceTrackingFn: "atualizou o rastreio",
  saveResellerSaleNoteFn: "informou a chave da nota de venda",
  uploadResellerSaleNoteXmlFn: "enviou o XML da nota de venda",
  saveResellerBlingFn: "salvou a nota de venda pelo Bling",
  disconnectResellerBlingFn: "desconectou o Bling da revenda",
  retryResellerSaleNoteFn: "pediu de novo a nota de venda ao Bling",
  createListing: "publicou um produto",
  publishProductsInBulk: "publicou produtos em massa",
  retryListings: "tentou publicar de novo",
  setListingsPausedFn: "pausou ou reativou publicações",
  updateListingPriceFn: "mudou o preço de uma publicação",
  retitleAndRetryListingFn: "corrigiu o título e tentou publicar de novo",
  saveSupplierReviewFn: "avaliou um fornecedor",
  clearNotificationsFn: "limpou os avisos",
  closeMyTicket: "encerrou um chamado",
  rateMyTicket: "avaliou um chamado",
  saveOnboardingSupplier: "escolheu o fornecedor inicial",
  saveOnboardingProductSources: "alterou o fornecedor do cadastro",
  disconnectStoreFn: "desconectou uma loja",
  createApiKeyFn: "criou uma chave de API",
  revokeApiKeyFn: "revogou uma chave de API",
  createWebhookEndpointFn: "criou um webhook",
  deleteWebhookEndpointFn: "excluiu um webhook",
  setWebhookEndpointEnabledFn: "ligou ou desligou um webhook",
  subscribeBilling: "assinou um plano",
  changeBillingPlan: "mudou de plano",
  openBillingPayment: "abriu o pagamento da mensalidade",
  changeBillingPaymentMethod: "mudou a forma de pagamento",
  cancelBilling: "cancelou a assinatura",
  saveOnboardingHolder: "mudou os dados do titular",
  createOwnBrandFn: "cadastrou a marca do fornecedor",
  updateOwnBrandFn: "mudou os dados da empresa ou o e-mail de pedidos",
  acceptSupplierInviteFn: "aceitou o convite de um fornecedor",
  acceptTermsFn: "aceitou os termos de uso",
  requestContractCodeFn: "pediu o código para assinar o contrato",
  signContractFn: "assinou o contrato",
  // Routes outside the server functions, named "area.action".
  "support.createTicket": "abriu um chamado",
  "support.reply": "respondeu um chamado",
  "profile.update": "mudou o nome ou a foto do perfil",
  "stores.connect": "conectou ou reconectou uma loja",
  "resellerBling.connect": "conectou o Bling da revenda",
};

export function impersonatedActionLabel(details: AdminEventDetails | null): string {
  const action = details?.action;
  const label = typeof action === "string" ? IMPERSONATED_ACTION_COPY[action] : undefined;
  return label ?? "fez uma alteração";
}

/** "Entrou como o fornecedor pelo chamado #6CFB95": who was entered and, for the team, why. */
function visitLabel(details: AdminEventDetails | null): string {
  const who = details?.profileKind === "supplier" ? "o fornecedor" : "o cliente";
  const ticket = details?.ticketCode;
  const reason = typeof ticket === "string" ? ` pelo chamado #${ticket}` : "";
  return `Entrou como ${who}${reason}`;
}

function courtesyPlanLabel(details: AdminEventDetails | null): string {
  const plan = details?.plan;
  if (typeof plan !== "string" || !isBillingPlanId(plan)) {
    return "um plano";
  }
  return `o plano ${billingPlan(plan).name}`;
}

function courtesyEndLabel(details: AdminEventDetails | null): string {
  const expiresAt = details?.expiresAt;
  return typeof expiresAt === "string" ? `até ${lastDayOf(expiresAt)}` : "sem data para acabar";
}

/** "do plano Pro", or "de um plano" when the plan is unknown. */
function courtesyPlanOf(details: AdminEventDetails | null): string {
  const plan = courtesyPlanLabel(details);
  return plan.startsWith("o ") ? `d${plan}` : `de ${plan}`;
}

function courtesyReasonLabel(details: AdminEventDetails | null): string {
  const reason = details?.reason;
  return typeof reason === "string" && reason !== "" ? `. Motivo: ${reason}` : "";
}

/** "Concedeu o plano Elite como cortesia, até 28/02/2027. Motivo: conta do cliente." */
function courtesyGivenCopy(verb: string, details: AdminEventDetails | null): string {
  const given = `${verb} ${courtesyPlanLabel(details)} como cortesia, ${courtesyEndLabel(details)}`;
  const stopped = details?.renewalStopped === true ? ". A assinatura paga parou de renovar" : "";
  return `${given}${courtesyReasonLabel(details)}${stopped}`;
}

const ACTION_COPY: Record<AdminAction, (details: AdminEventDetails | null) => string> = {
  impersonated: (details) => visitLabel(details),
  impersonation_ended: () => "Saiu da conta do cliente",
  acted_as_customer: (details) => `Como o cliente: ${impersonatedActionLabel(details)}`,
  email_changed: () => "Trocou o e-mail (aguarda confirmação)",
  email_confirmed_by_team: () => "Confirmou o e-mail no lugar do cliente",
  profile_updated: () => "Editou nome ou e-mail",
  role_changed: (details) => {
    const role = CUSTOMER_ROLES.find((known) => known === details?.role);
    return role
      ? `Definiu o papel como ${CUSTOMER_ROLE_LABELS[role].toLowerCase()}`
      : "Mudou o papel";
  },
  ban_changed: (details) => (details?.banned ? "Bloqueou a conta" : "Desbloqueou a conta"),
  sessions_revoked: () => "Desconectou o cliente de todos os aparelhos",
  password_reset_sent: () => "Enviou redefinição de senha",
  onboarding_reminder_sent: () => "Enviou lembrete dos primeiros passos",
  team_ticket_opened: () => "Abriu um chamado com uma mensagem da equipe",
  group_notice_sent: () => "Mandou uma mensagem da equipe para um grupo de revendedores",
  // Kept for the history of accounts changed before the address stopped being asked for.
  region_updated: (details) => `Mudou a região${details?.state ? ` para ${details.state}` : ""}`,
  // Kept for the history of shops changed while each one sold a single supplier.
  store_supplier_changed: (details) =>
    `Trocou o fornecedor de uma loja${details?.supplierName ? ` para ${details.supplierName}` : ""}`,
  store_supplier_added: (details) =>
    `Adicionou ${details?.supplierName ? details.supplierName : "um fornecedor"} a uma loja`,
  store_supplier_removed: (details) =>
    `Tirou ${details?.supplierName ? details.supplierName : "um fornecedor"} de uma loja`,
  store_disconnected: () => "Desconectou uma loja",
  store_buyer_address_released: (details) =>
    `Liberou ${details?.storeName ? details.storeName : "uma loja"} para publicar: o endereço de compra não é o de ${details?.supplierName ? details.supplierName : "um fornecedor"}`,
  issue_assigned: (details) => `Assumiu: ${issueLabel(details)}`,
  issue_released: (details) => `Devolveu à equipe: ${issueLabel(details)}`,
  issue_snoozed: (details) =>
    `Adiou por ${details?.days ?? "alguns"} ${details?.days === 1 ? "dia" : "dias"}: ${issueLabel(details)}`,
  issue_unsnoozed: (details) => `Retomou: ${issueLabel(details)}`,
  team_invited: (details) => {
    const role = CUSTOMER_ROLES.find((known) => known === details?.role);
    const as = role ? ` como ${CUSTOMER_ROLE_LABELS[role].toLowerCase()}` : "";
    return details?.resent
      ? `Reenviou o convite para a equipe${as}`
      : `Convidou para a equipe${as}`;
  },
  courtesy_granted: (details) => courtesyGivenCopy("Concedeu", details),
  courtesy_changed: (details) => courtesyGivenCopy("Mudou para", details),
  courtesy_revoked: (details) =>
    `Retirou a cortesia ${courtesyPlanOf(details)}${courtesyReasonLabel(details)}`,
  // Not the team's doing: the customer tried to send a contact and the server refused it.
  contact_blocked: (details) => `Tentou enviar ${contactKindsLabel(details)} no pedido (bloqueado)`,
};

/** One line of the customer's timeline, in the admin's words. */
export function describeAdminEvent(action: string, details: AdminEventDetails | null): string {
  if (!isAdminAction(action)) {
    return "Ação do administrador";
  }
  return ACTION_COPY[action](details);
}
