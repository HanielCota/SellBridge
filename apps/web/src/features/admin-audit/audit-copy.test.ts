import { describe, expect, it } from "vitest";
import type { AuditEntry } from "@sellbridge/database/repositories";
import {
  auditActorLabel,
  auditChange,
  auditEmptyTitle,
  auditSubjectKind,
  describeAuditEntry,
  describeVisit,
  visitInsideLabels,
  visitSpanLabel,
} from "./audit-copy";

const base = { details: null, subjectLabel: null };

describe("audit copy", () => {
  it("says what the team did in each source, in Portuguese", () => {
    expect(describeAuditEntry({ ...base, source: "account", action: "impersonated" })).toBe(
      "Entrou como o cliente",
    );
    expect(describeAuditEntry({ ...base, source: "catalog", action: "product.deactivated" })).toBe(
      "Desativou o produto",
    );
    expect(
      describeAuditEntry({
        ...base,
        source: "catalog",
        action: "catalog.csv_imported",
        details: { created: 3, updated: 1 },
      }),
    ).toBe("Importou produtos por CSV: 3 criados e 1 atualizado");
    expect(
      describeAuditEntry({
        ...base,
        source: "support",
        action: "ticket.status_changed",
        details: { from: "open", to: "closed" },
      }),
    ).toBe("Mudou a situação de Aguardando suporte para Encerrado");
    expect(
      describeAuditEntry({
        ...base,
        source: "support",
        action: "ticket.priority_changed",
        details: { from: "normal", to: "urgent" },
      }),
    ).toBe("Mudou a prioridade de Normal para Urgente");
  });

  it("says only the new value when the entry did not keep the previous one", () => {
    expect(
      describeAuditEntry({
        ...base,
        source: "support",
        action: "ticket.status_changed",
        details: { to: "closed" },
      }),
    ).toBe("Mudou a situação para Encerrado");
    expect(
      describeAuditEntry({
        ...base,
        source: "support",
        action: "ticket.category_changed",
        details: { from: null, to: "payment" },
      }),
    ).toBe("Mudou o tema para Pagamento ou repasse");
  });

  it("names the reason of a supplier flag applied or revoked", () => {
    expect(
      describeAuditEntry({
        ...base,
        source: "catalog",
        action: "supplier.flag_applied",
        details: { flagId: "f-1", reason: "slow_support" },
      }),
    ).toBe("Aplicou uma advertência ao fornecedor: Atraso para responder");
    expect(
      describeAuditEntry({
        ...base,
        source: "catalog",
        action: "supplier.flag_applied",
        details: { flagId: "f-1", reason: "unknown" },
      }),
    ).toBe("Aplicou uma advertência ao fornecedor");
    expect(
      describeAuditEntry({ ...base, source: "catalog", action: "supplier.flag_revoked" }),
    ).toBe("Retirou uma advertência do fornecedor");
  });

  it("says when the 3rd flag put the supplier out, apart from a deactivation by hand", () => {
    const deactivated = { ...base, source: "catalog" as const, action: "supplier.deactivated" };
    expect(
      describeAuditEntry({ ...deactivated, details: { pausedTargets: 2, cause: "third_flag" } }),
    ).toBe("Desativou o fornecedor na 3ª advertência");
    expect(describeAuditEntry({ ...deactivated, details: { pausedTargets: 2 } })).toBe(
      "Desativou o fornecedor",
    );
  });

  it("names a refused contact by its kinds, on an account or a supplier link", () => {
    const details = { channel: "seller_app", field: "notes", kinds: "phone,email", tenantId: null };
    expect(
      describeAuditEntry({ ...base, source: "account", action: "contact_blocked", details }),
    ).toBe("Tentou enviar telefone e e-mail no pedido (bloqueado)");
    expect(
      describeAuditEntry({
        ...base,
        source: "catalog",
        action: "contact_blocked",
        details: { ...details, kinds: "social" },
      }),
    ).toBe("Tentou enviar rede social no pedido (bloqueado)");
  });

  it("names who tried to send a contact: the customer or the supplier's link, not a removed user", () => {
    const blocked = { action: "contact_blocked", actorName: null };
    expect(auditActorLabel({ ...blocked, source: "account" })).toBe("O próprio cliente");
    expect(auditActorLabel({ ...blocked, source: "catalog" })).toBe("Fornecedor pelo link");
    expect(auditActorLabel({ action: "impersonated", actorName: null, source: "account" })).toBe(
      "Usuário removido",
    );
    expect(auditActorLabel({ action: "impersonated", actorName: "Ana", source: "account" })).toBe(
      "Ana",
    );
  });

  it("falls back to a neutral line for an action it does not know", () => {
    expect(describeAuditEntry({ ...base, source: "catalog", action: "catalog.unknown" })).toBe(
      "Alteração no catálogo",
    );
    expect(describeAuditEntry({ ...base, source: "support", action: "ticket.new_kind" })).toBe(
      "Alteração no chamado",
    );
  });

  it("names the spreadsheet, the period and whether the team was named in an export", () => {
    expect(
      describeAuditEntry({
        ...base,
        source: "account",
        action: "report.exported",
        details: { kind: "equipe", period: "2026-10", names: true },
      }),
    ).toBe("Baixou a planilha da equipe de Outubro de 2026");
    expect(
      describeAuditEntry({
        ...base,
        source: "account",
        action: "report.exported",
        details: { kind: "chamados", period: "2026-10-01..2026-10-15", names: false },
      }),
    ).toBe("Baixou a planilha dos chamados de 01/10/2026 a 15/10/2026, sem os nomes da equipe");
  });
});

describe("team changes", () => {
  it("names taking away and giving back team access and cancelling an invite", () => {
    const access = { ...base, source: "account" as const, action: "ban_changed" };

    expect(describeAuditEntry({ ...access, details: { banned: true, team: true } })).toBe(
      "Tirou o acesso ao painel da equipe",
    );
    expect(describeAuditEntry({ ...access, details: { banned: false, team: true } })).toBe(
      "Devolveu o acesso ao painel da equipe",
    );
    expect(
      describeAuditEntry({ ...base, source: "account", action: "team_invite_cancelled" }),
    ).toBe("Cancelou o convite para a equipe");
  });
});

describe("assistant key audit lines", () => {
  const keyEntry = { subjectLabel: "Guilherme", source: "account" as const };

  it("names the key created and revoked", () => {
    const details = { team: true, keyName: "Notebook", keyPrefix: "sb_mcp_abc" };

    expect(describeAuditEntry({ ...keyEntry, action: "assistant_key_created", details })).toBe(
      "Criou a chave de assistente de IA “Notebook”",
    );
    expect(describeAuditEntry({ ...keyEntry, action: "assistant_key_revoked", details })).toBe(
      "Revogou a chave de assistente de IA “Notebook”",
    );
  });

  it("files the key lines under the team", () => {
    const entry = { source: "account" as const, entityType: null, details: null };

    expect(auditSubjectKind({ ...entry, action: "assistant_key_created" })).toBe("Equipe");
  });
});

describe("auditSubjectKind", () => {
  const account = { source: "account" as const, entityType: null, details: null };

  it("tells customers, suppliers, products, tickets and the team apart", () => {
    expect(auditSubjectKind({ ...account, action: "ban_changed" })).toBe("Cliente");
    expect(
      auditSubjectKind({
        ...account,
        action: "impersonated",
        details: { profileKind: "supplier" },
      }),
    ).toBe("Fornecedor");
    expect(
      auditSubjectKind({
        ...account,
        action: "role_changed",
        details: { role: "agent", from: "admin" },
      }),
    ).toBe("Equipe");
    expect(
      auditSubjectKind({ ...account, source: "catalog", entityType: "product", action: "x" }),
    ).toBe("Produto");
    expect(auditSubjectKind({ ...account, source: "support", action: "ticket.assigned" })).toBe(
      "Chamado",
    );
  });
});

describe("auditChange", () => {
  it("shows a ticket status change in the team's words", () => {
    expect(
      auditChange({ action: "ticket.status_changed", details: { from: "open", to: "closed" } }),
    ).toEqual({ label: "Situação", before: "Aguardando suporte", after: "Encerrado" });
  });

  it("shows a team role change and nothing for actions without the old value", () => {
    expect(
      auditChange({ action: "role_changed", details: { role: "supervisor", from: "agent" } }),
    ).toEqual({ label: "Cargo", before: "Atendente", after: "Supervisor" });
    expect(auditChange({ action: "role_changed", details: { role: "agent" } })).toBeNull();
    expect(auditChange({ action: "email_changed", details: null })).toBeNull();
  });
});

function visitEntry(id: string, action: string, at: string, details: AuditEntry["details"]) {
  return {
    id,
    source: "account" as const,
    action,
    actorId: "ana",
    actorName: "Ana",
    subjectLabel: "Ateliê",
    subjectId: "u1",
    entityType: null,
    details,
    createdAt: new Date(at),
  };
}

describe("visit copy", () => {
  it("says whose account, for how long, why and what was done inside", () => {
    const visit = {
      kind: "visit" as const,
      id: "v",
      start: visitEntry("s", "impersonated", "2026-11-30T05:31:00Z", {
        profileKind: "supplier",
        ticketCode: "6CFB95",
      }),
      end: visitEntry("e", "impersonation_ended", "2026-11-30T05:49:00Z", null),
      actions: [
        visitEntry("a", "acted_as_customer", "2026-11-30T05:40:00Z", {
          action: "updateShipmentFn",
        }),
      ],
    };

    expect(describeVisit(visit)).toBe("Entrou na conta do fornecedor por 18 min");
    expect(visitSpanLabel(visit)).toBe("02:31 → 02:49 · pelo chamado #6CFB95");
    expect(visitInsideLabels(visit)).toEqual(["Atualizou um envio"]);
  });

  it("marks a visit with no change and one with no exit", () => {
    const start = visitEntry("s", "impersonated", "2026-11-30T05:10:00Z", null);
    const end = visitEntry("e", "impersonation_ended", "2026-11-30T05:14:00Z", null);

    expect(visitSpanLabel({ kind: "visit", id: "v", start, end, actions: [] })).toBe(
      "02:10 → 02:14 · sem nada alterado",
    );
    expect(describeVisit({ kind: "visit", id: "v", start, end: null, actions: [] })).toBe(
      "Entrou na conta do cliente",
    );
  });
});

describe("auditEmptyTitle", () => {
  const none = { actorName: null, period: undefined, query: undefined, areaChosen: false };

  it("says which person and period found nothing", () => {
    expect(auditEmptyTitle({ ...none, actorName: "Camila", period: "7-dias" })).toBe(
      "Nenhuma ação de Camila nos últimos 7 dias",
    );
  });

  it("has no filtered title without filters and a short one for an area alone", () => {
    expect(auditEmptyTitle(none)).toBeNull();
    expect(auditEmptyTitle({ ...none, query: "  " })).toBeNull();
    expect(auditEmptyTitle({ ...none, areaChosen: true })).toBe("Nenhuma ação nesta área");
  });
});
