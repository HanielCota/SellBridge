import type { AuditEntry } from "@sellbridge/database/repositories";
import { Link } from "@tanstack/react-router";
import { auditSubjectKind } from "@/features/admin-audit/audit-copy";

const LINK_CLASSES =
  "font-medium underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground";

/** The name, linked to where the team handles it when there is such a page. */
function SubjectName({ entry }: { entry: AuditEntry }) {
  const label = entry.subjectLabel ?? "Removido";
  const id = entry.subjectId;
  if (id !== null && entry.source === "account") {
    return (
      <Link to="/admin/clientes/$userId" params={{ userId: id }} className={LINK_CLASSES}>
        {label}
      </Link>
    );
  }
  if (id !== null && entry.source === "support") {
    return (
      <Link to="/admin/chamados/$ticketId" params={{ ticketId: id }} className={LINK_CLASSES}>
        {label}
      </Link>
    );
  }
  const sellerTenant = entry.details?.["tenantId"];
  if (id !== null && typeof sellerTenant === "string" && entry.action.startsWith("product.")) {
    return (
      <Link
        to="/admin/products"
        search={{
          tenantId: sellerTenant,
          product: entry.entityType === "product" ? id : undefined,
        }}
        className={LINK_CLASSES}
      >
        {label}
      </Link>
    );
  }
  if (id !== null && entry.entityType === "supplier") {
    return (
      <Link
        to="/admin/fornecedores/$supplierId"
        params={{ supplierId: id }}
        className={LINK_CLASSES}
      >
        {label}
      </Link>
    );
  }
  return <span className="font-medium">{label}</span>;
}

/** "Carla Pet" over "Cliente": what the entry was about and what kind of thing it is. */
export function AuditSubject({ entry }: { entry: AuditEntry }) {
  return (
    <span className="block min-w-0 text-sm">
      <span className="block truncate" title={entry.subjectLabel ?? undefined}>
        <SubjectName entry={entry} />
      </span>
      <span className="block text-footnote text-muted-foreground">{auditSubjectKind(entry)}</span>
    </span>
  );
}
