import { describe, expect, it } from "vitest";
import { auditActorLabel, auditChange, auditSubjectKind, describeAuditEntry } from "./audit-copy";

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
    ).toBe("Mudou a situação para Encerrado");
    expect(
      describeAuditEntry({
        ...base,
        source: "support",
        action: "ticket.priority_changed",
        details: { from: "normal", to: "urgent" },
      }),
    ).toBe("Mudou a prioridade para Urgente");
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
