import { SELLER_PRODUCT_ACTION_LABELS } from "@/features/seller-products/action-labels";
import type { AuditEntry } from "@sellbridge/database/repositories";
import {
  CUSTOMER_ROLE_LABELS,
  CUSTOMER_ROLES,
  TICKET_CATEGORY_LABELS,
  TICKET_PRIORITY_LABELS,
  TICKET_STATUS_LABELS,
} from "@sellbridge/shared/schemas";
import { brazilianDate } from "@sellbridge/shared/brazil-time";
import { monthLabel } from "@sellbridge/shared/report-period";
import type { AuditPeriod } from "@sellbridge/shared/schemas";
import {
  contactKindsLabel,
  describeAdminEvent,
  impersonatedActionLabel,
} from "@/features/admin/admin-actions";
import { formatClock } from "@/lib/relative-time";
import { visitDurationLabel, type AuditVisit } from "./audit-timeline";
import {
  SUPPLIER_FLAG_REASON_LABELS,
  SUPPLIER_FLAG_REASONS,
} from "@sellbridge/shared/supplier-flags";

type AuditDetails = AuditEntry["details"];

/** The actions the assistant key repository records; this file stays free of database code. */
const ASSISTANT_KEY_AUDIT_ACTIONS = {
  created: "assistant_key_created",
  revoked: "assistant_key_revoked",
} as const;
type DescribedEntry = Pick<AuditEntry, "source" | "action" | "details" | "subjectLabel">;

/** The catalog actions the admin's supplier screens record (see `catalog-audit.server.ts`). */
const CATALOG_COPY: Readonly<Record<string, string>> = {
  ...SELLER_PRODUCT_ACTION_LABELS,
  "supplier.created": "Cadastrou o fornecedor",
  "supplier.updated": "Editou o fornecedor",
  "supplier.activated": "Ativou o fornecedor",
  "supplier.deactivated": "Desativou o fornecedor",
  "supplier.approved": "Aprovou o cadastro do fornecedor",
  "supplier.refused": "Recusou o cadastro do fornecedor",
  "product.created": "Cadastrou o produto",
  "product.updated": "Editou o produto",
  "product.activated": "Ativou o produto",
  "product.deactivated": "Desativou o produto",
  "product.published": "Publicou o rascunho do fornecedor",
  "product.deleted": "Excluiu o produto de vez",
  "product.removed": "Excluiu o produto (guardado por ter anúncios ou vendas)",
  "product.restored": "Restaurou o produto excluído",
  "supplier.flag_applied": "Aplicou uma advertência ao fornecedor",
  "supplier.flag_revoked": "Retirou uma advertência do fornecedor",
};

const STATUS_LABELS: Readonly<Record<string, string>> = TICKET_STATUS_LABELS;
const PRIORITY_LABELS: Readonly<Record<string, string>> = TICKET_PRIORITY_LABELS;
const CATEGORY_LABELS: Readonly<Record<string, string>> = TICKET_CATEGORY_LABELS;

function textDetail(details: AuditDetails, key: string): string | null {
  const value = details?.[key];
  return typeof value === "string" ? value : null;
}

function countDetail(details: AuditDetails, key: string): number {
  const value = details?.[key];
  return typeof value === "number" ? value : 0;
}

function plural(count: number, one: string, other: string): string {
  return `${count} ${count === 1 ? one : other}`;
}

/** "Aplicou uma advertência ao fornecedor: Erro em pedido" (MVP function 6). */
function describeFlagApplied(details: AuditDetails): string {
  const reason = SUPPLIER_FLAG_REASONS.find((known) => known === textDetail(details, "reason"));
  if (reason === undefined) {
    return "Aplicou uma advertência ao fornecedor";
  }
  return `Aplicou uma advertência ao fornecedor: ${SUPPLIER_FLAG_REASON_LABELS[reason]}`;
}

function describeCatalog(action: string, details: AuditDetails): string {
  if (action === "supplier.flag_applied") {
    return describeFlagApplied(details);
  }
  if (action === "supplier.deactivated" && textDetail(details, "cause") === "third_flag") {
    return "Desativou o fornecedor na 3ª advertência";
  }
  if (action === "contact_blocked") {
    return `Tentou enviar ${contactKindsLabel(details)} no pedido (bloqueado)`;
  }
  if (action === "catalog.csv_imported") {
    const created = plural(countDetail(details, "created"), "criado", "criados");
    const updated = plural(countDetail(details, "updated"), "atualizado", "atualizados");
    return `Importou produtos por CSV: ${created} e ${updated}`;
  }
  return CATALOG_COPY[action] ?? "Alteração no catálogo";
}

function labelOf(labels: Readonly<Record<string, string>>, value: string | null): string {
  if (value === null) {
    return "—";
  }
  return labels[value] ?? value;
}

/**
 * "Mudou a situação de Aberto para Encerrado"; older entries that did not keep the previous value
 * still read "Mudou a situação para Encerrado".
 */
function changeSentence(
  subject: string,
  labels: Readonly<Record<string, string>>,
  to: string | null,
  from: string | null,
): string {
  const after = labelOf(labels, to);
  if (from === null) {
    return `Mudou ${subject} para ${after}`;
  }
  return `Mudou ${subject} de ${labelOf(labels, from)} para ${after}`;
}

const SUPPORT_COPY: Readonly<Record<string, (to: string | null, from: string | null) => string>> = {
  "ticket.status_changed": (to, from) => changeSentence("a situação", STATUS_LABELS, to, from),
  "ticket.priority_changed": (to, from) =>
    changeSentence("a prioridade", PRIORITY_LABELS, to, from),
  "ticket.category_changed": (to, from) => changeSentence("o tema", CATEGORY_LABELS, to, from),
  "ticket.assigned": (to) => (to === null ? "Tirou o responsável" : "Definiu o responsável"),
  "ticket.order_linked": (to) => `Vinculou o pedido #${to ?? ""}`,
  "ticket.order_unlinked": (_to, from) => `Desvinculou o pedido #${from ?? ""}`,
  "ticket.follower_added": () => "Adicionou um colega ao chamado",
};

function describeSupport(action: string, details: AuditDetails): string {
  const copy = SUPPORT_COPY[action];
  if (copy === undefined) {
    return "Alteração no chamado";
  }
  return copy(textDetail(details, "to"), textDetail(details, "from"));
}

const EXPORT_FILE_LABELS: Readonly<Record<string, string>> = {
  equipe: "a planilha da equipe",
  chamados: "a planilha dos chamados",
  clientes: "a planilha dos clientes",
  auditoria: "a planilha da auditoria",
};

/** "2026-10" → "Outubro de 2026"; "2026-10-01..2026-10-15" → "01/10/2026 a 15/10/2026". */
function exportPeriodLabel(period: string | null): string | null {
  if (period === null) {
    return null;
  }
  if (/^\d{4}-\d{2}$/.test(period)) {
    return monthLabel(period);
  }
  const [from, to] = period.split("..");
  if (from === undefined || to === undefined) {
    return period;
  }
  return `${brazilianDate(from)} a ${brazilianDate(to)}`;
}

/** "Baixou a planilha da equipe de Outubro de 2026, sem os nomes". */
function describeReportExport(details: AuditDetails): string {
  const file = EXPORT_FILE_LABELS[textDetail(details, "kind") ?? ""] ?? "uma planilha";
  const period = exportPeriodLabel(textDetail(details, "period"));
  const withPeriod = period === null ? `Baixou ${file}` : `Baixou ${file} de ${period}`;
  return details?.["names"] === false ? `${withPeriod}, sem os nomes da equipe` : withPeriod;
}

function describeAssistantKey(entry: DescribedEntry): string | null {
  const keyName = textDetail(entry.details, "keyName");
  const named = keyName === null ? "" : ` “${keyName}”`;
  if (entry.action === ASSISTANT_KEY_AUDIT_ACTIONS.created) {
    return `Criou a chave de assistente de IA${named}`;
  }
  if (entry.action === ASSISTANT_KEY_AUDIT_ACTIONS.revoked) {
    return `Revogou a chave de assistente de IA${named}`;
  }
  return null;
}

/** Changes to the SellBridge team itself, recorded on the person's account. */
function describeTeamChange(entry: DescribedEntry): string | null {
  if (entry.action === "team_invite_cancelled") {
    return "Cancelou o convite para a equipe";
  }
  const assistantKey = describeAssistantKey(entry);
  if (assistantKey !== null) {
    return assistantKey;
  }
  if (entry.action !== "ban_changed" || entry.details?.["team"] !== true) {
    return null;
  }
  return entry.details["banned"] === true
    ? "Tirou o acesso ao painel da equipe"
    : "Devolveu o acesso ao painel da equipe";
}

/** One line of the audit, in the team's words. */
export function describeAuditEntry(entry: DescribedEntry): string {
  if (entry.action === "report.exported") {
    return describeReportExport(entry.details);
  }
  const teamChange = describeTeamChange(entry);
  if (teamChange !== null) {
    return teamChange;
  }
  if (entry.source === "account") {
    return describeAdminEvent(entry.action, entry.details);
  }
  if (entry.source === "catalog") {
    return describeCatalog(entry.action, entry.details);
  }
  return describeSupport(entry.action, entry.details);
}

export const AUDIT_SOURCE_LABELS: Record<AuditEntry["source"], string> = {
  account: "Conta do cliente",
  catalog: "Catálogo",
  support: "Suporte",
};

/**
 * Who did it. A refused contact is the customer's own try (or the supplier's, through its link),
 * so it has no team member; any other entry without one lost its author.
 */
export function auditActorLabel(
  entry: Pick<AuditEntry, "action" | "actorName" | "source">,
): string {
  if (entry.actorName !== null) {
    return entry.actorName;
  }
  if (entry.action !== "contact_blocked") {
    return "Usuário removido";
  }
  return entry.source === "catalog" ? "Fornecedor pelo link" : "O próprio cliente";
}

type SubjectEntry = Pick<AuditEntry, "source" | "action" | "details" | "entityType">;

const TEAM_ACTIONS = new Set([
  "team_invite_cancelled",
  ASSISTANT_KEY_AUDIT_ACTIONS.created,
  ASSISTANT_KEY_AUDIT_ACTIONS.revoked,
]);

/** What the "Sobre" column points at, under its name: "Cliente", "Fornecedor", "Chamado"… */
export function auditSubjectKind(entry: SubjectEntry): string {
  if (entry.source === "support") {
    return "Chamado";
  }
  if (entry.source === "catalog") {
    return entry.entityType === "product" ? "Produto" : "Fornecedor";
  }
  const isTeam = TEAM_ACTIONS.has(entry.action) || entry.details?.["team"] === true;
  if (isTeam || (entry.action === "role_changed" && entry.details?.["from"] !== undefined)) {
    return "Equipe";
  }
  return entry.details?.["profileKind"] === "supplier" ? "Fornecedor" : "Cliente";
}

export interface AuditChange {
  label: string;
  before: string;
  after: string;
}

const TICKET_CHANGE_LABELS: Readonly<Record<string, [string, Readonly<Record<string, string>>]>> = {
  "ticket.status_changed": ["Situação", STATUS_LABELS],
  "ticket.priority_changed": ["Prioridade", PRIORITY_LABELS],
  "ticket.category_changed": ["Tema", CATEGORY_LABELS],
};

function roleLabel(value: string | null): string {
  const role = CUSTOMER_ROLES.find((known) => known === value);
  return role === undefined ? "—" : CUSTOMER_ROLE_LABELS[role];
}

/** The before and after the side panel shows, for the actions that keep the old value. */
export function auditChange(entry: Pick<AuditEntry, "action" | "details">): AuditChange | null {
  const ticketChange = TICKET_CHANGE_LABELS[entry.action];
  if (ticketChange !== undefined) {
    const [label, labels] = ticketChange;
    return {
      label,
      before: labelOf(labels, textDetail(entry.details, "from")),
      after: labelOf(labels, textDetail(entry.details, "to")),
    };
  }
  const from = textDetail(entry.details, "from");
  if (entry.action !== "role_changed" || from === null) {
    return null;
  }
  return {
    label: "Cargo",
    before: roleLabel(from),
    after: roleLabel(textDetail(entry.details, "role")),
  };
}

/** "Entrou na conta do fornecedor por 18 min"; without the exit, just the entry. */
export function describeVisit(visit: AuditVisit): string {
  const whose =
    visit.start.details?.["profileKind"] === "supplier" ? "do fornecedor" : "do cliente";
  const duration = visitDurationLabel(visit);
  return duration === null
    ? `Entrou na conta ${whose}`
    : `Entrou na conta ${whose} por ${duration}`;
}

/** "02:31 → 02:49 · pelo chamado #6CFB95 · sem nada alterado". */
export function visitSpanLabel(visit: AuditVisit): string {
  const start = formatClock(new Date(visit.start.createdAt));
  const span =
    visit.end === null
      ? `${start} · sem saída registrada`
      : `${start} → ${formatClock(new Date(visit.end.createdAt))}`;
  const ticket = textDetail(visit.start.details, "ticketCode");
  const reason = ticket === null ? [] : [`pelo chamado #${ticket}`];
  const nothing = visit.end !== null && visit.actions.length === 0 ? ["sem nada alterado"] : [];
  return [span, ...reason, ...nothing].join(" · ");
}

/** What was done inside, one line each: "Atualizou um envio". */
export function visitInsideLabels(visit: AuditVisit): string[] {
  return visit.actions.map((action) => {
    const label = impersonatedActionLabel(action.details);
    return label.charAt(0).toUpperCase() + label.slice(1);
  });
}

const PERIOD_PHRASES: Record<AuditPeriod, string> = {
  hoje: "hoje",
  "7-dias": "nos últimos 7 dias",
  "30-dias": "nos últimos 30 dias",
};

export const AUDIT_PERIOD_LABELS: Record<AuditPeriod, string> = {
  hoje: "Hoje",
  "7-dias": "7 dias",
  "30-dias": "30 dias",
};

interface EmptyFilters {
  actorName: string | null;
  period: AuditPeriod | undefined;
  query: string | undefined;
  areaChosen: boolean;
}

/** "Nenhuma ação de Camila nos últimos 7 dias"; null when nothing is filtered. */
export function auditEmptyTitle(filters: EmptyFilters): string | null {
  const query = filters.query?.trim() ?? "";
  const parts = [
    filters.actorName === null ? null : `de ${filters.actorName}`,
    query === "" ? null : `com “${query}”`,
    filters.period === undefined ? null : PERIOD_PHRASES[filters.period],
  ].filter((part) => part !== null);
  if (parts.length > 0) {
    return ["Nenhuma ação", ...parts].join(" ");
  }
  return filters.areaChosen ? "Nenhuma ação nesta área" : null;
}
