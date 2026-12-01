import { SNOOZE_DAYS } from "@sellbridge/shared/schemas";
import { Link } from "@tanstack/react-router";
import { Icon } from "@/components/icons/icon";
import { MenuDotsIcon } from "@/components/icons/solar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  adminAssignCustomerIssue,
  adminSnoozeCustomerIssue,
} from "@/features/admin/customers.functions";
import type { CustomerIssueGroup } from "@/features/admin/customer-issue-groups";
import { useAdminAction } from "@/features/admin/use-admin-action";

function plural(days: number): string {
  return `${days} ${days === 1 ? "dia" : "dias"}`;
}

/** Taking or snoozing a customer acts on every issue of theirs, so the row moves as one. */
function useGroupActions(group: CustomerIssueGroup, adminId: string) {
  const userId = group.customer.id;
  const kinds = group.entries.map((entry) => entry.issue.kind);
  const allMine = group.entries.every((entry) => entry.triage?.assigneeId === adminId);
  const assign = useAdminAction(
    () =>
      Promise.all(
        kinds.map((issue) => adminAssignCustomerIssue({ data: { userId, issue, take: !allMine } })),
      ),
    allMine ? "Cliente devolvido para a equipe" : "Cliente atribuído a você",
  );
  const snooze = useAdminAction(
    (days: number | null) =>
      Promise.all(
        kinds.map((issue) => adminSnoozeCustomerIssue({ data: { userId, issue, days } })),
      ),
    "Pendências atualizadas",
  );
  return { assign, snooze, allMine };
}

/**
 * "⋯" beside the main button: take the customer or hand them back, snooze them for a few days
 * (or bring them back), answer their tickets and open their page.
 */
export function CustomerIssueMenu({
  group,
  adminId,
  snoozed,
}: {
  group: CustomerIssueGroup;
  adminId: string;
  snoozed: boolean;
}) {
  const { assign, snooze, allMine } = useGroupActions(group, adminId);
  const busy = assign.isPending || snooze.isPending;
  const hasTickets = group.entries.some((entry) => entry.issue.kind === "ticket");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Mais ações para ${group.customer.name}`}
          disabled={busy}
        >
          <Icon icon={MenuDotsIcon} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={() => assign.mutate(undefined)}>
          {allMine ? "Devolver para a equipe" : "Assumir"}
        </DropdownMenuItem>
        {snoozed ? (
          <DropdownMenuItem onSelect={() => snooze.mutate(null)}>Trazer de volta</DropdownMenuItem>
        ) : (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Adiar</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {SNOOZE_DAYS.map((days) => (
                <DropdownMenuItem key={days} onSelect={() => snooze.mutate(days)}>
                  {plural(days)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        <DropdownMenuSeparator />
        {hasTickets ? (
          <DropdownMenuItem asChild>
            <Link to="/admin/chamados" search={{ status: "open", query: group.customer.email }}>
              Responder os chamados
            </Link>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem asChild>
          <Link to="/admin/clientes/$userId" params={{ userId: group.customer.id }}>
            Abrir a ficha do cliente
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
