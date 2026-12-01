import type { CustomerIssue } from "@sellbridge/shared/customer-health";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { useImpersonate } from "@/features/admin/use-impersonate";

interface IssueActionProps {
  customer: { id: string; email: string; banned: boolean };
  issue: CustomerIssue;
}

/** Where the reseller fixes each problem, so the admin lands right on it. */
const IMPERSONATE_TARGETS = {
  store: { path: "/lojas", label: "Reconectar" },
  listings: { path: "/publicacoes", label: "Ver erros" },
  cooling: { path: "/dashboard", label: "Ver painel" },
} as const;

/**
 * The one button that moves an issue forward: open the customer's account on the page where it
 * is fixed, or answer their ticket. Onboarding has none since the reminder e-mail was cut
 * (30/11/2026): the customer sees their next step in the app.
 */
export function CustomerIssueAction({ customer, issue }: IssueActionProps) {
  const { impersonate, pendingUserId } = useImpersonate();
  if (issue.kind === "ticket") {
    return (
      <Button variant="outline" size="sm" asChild>
        <Link to="/admin/chamados" search={{ status: "open", query: customer.email }}>
          Responder
        </Link>
      </Button>
    );
  }
  if (issue.kind === "onboarding") {
    return null;
  }
  if (issue.kind === "courtesy") {
    return (
      <Button variant="outline" size="sm" asChild>
        <Link
          to="/admin/clientes/$userId"
          params={{ userId: customer.id }}
          search={{ secao: "conta" }}
        >
          Ver cortesia
        </Link>
      </Button>
    );
  }
  const target = IMPERSONATE_TARGETS[issue.kind];
  // Said on screen: a disabled button's tooltip never shows on touch, nor in some browsers.
  if (customer.banned) {
    return (
      <span className="text-xs text-muted-foreground">
        Desbloqueie a conta para entrar como o cliente
      </span>
    );
  }
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pendingUserId !== null}
      onClick={() => void impersonate(customer.id, target.path)}
    >
      {pendingUserId === customer.id ? "Entrando…" : target.label}
    </Button>
  );
}
