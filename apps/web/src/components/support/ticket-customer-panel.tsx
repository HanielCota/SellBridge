import { CopyIcon, Login2Icon, PassportMinimalisticIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { TicketSummary, TicketThread } from "@sellbridge/database/repositories";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { CustomerContactDetails } from "@/components/admin/customer-contact-details";
import { SmartDate } from "@/components/data/smart-date";
import { AdminPanel, AdminRows } from "@/components/admin-console";
import { TicketStateStatus } from "@/components/admin-tickets/ticket-statuses";
import { Button, buttonVariants } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { StaffCustomerContact } from "@/features/admin/customer-contact";
import { useImpersonate } from "@/features/admin/use-impersonate";
import { enterAccountAction, type EnterAccountAction } from "@/features/support/enter-account";
import { copyToClipboard } from "@/lib/clipboard";
import { UserAvatar } from "@/components/layout/user-avatar";

function PanelAction({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** The customer file is an admin page; agents and supervisors do not see the shortcut. */
function CustomerFileLink({ userId }: { userId: string }) {
  return (
    <PanelAction label="Ver ficha do cliente">
      <Button asChild variant="outline" size="icon-sm" aria-label="Ver ficha do cliente">
        <Link to="/admin/clientes/$userId" params={{ userId }}>
          <Icon icon={PassportMinimalisticIcon} aria-hidden="true" />
        </Link>
      </Button>
    </PanelAction>
  );
}

function EnterAccountButton({ userId, action }: { userId: string; action: EnterAccountAction }) {
  const { impersonate, pendingUserId } = useImpersonate();
  return (
    <PanelAction label={action.hint}>
      <Button
        variant="outline"
        size="icon-sm"
        aria-label={action.label}
        disabled={pendingUserId !== null}
        onClick={() => void impersonate(userId, action.path)}
      >
        <Icon icon={Login2Icon} aria-hidden="true" />
      </Button>
    </PanelAction>
  );
}

export interface CustomerAccess {
  isSelf: boolean;
  canManageCustomers: boolean;
  canImpersonate: boolean;
}

function CustomerActions({
  ticket,
  access,
}: {
  ticket: TicketThread["ticket"];
  access: CustomerAccess;
}) {
  const enterAccount = enterAccountAction({
    tenantKind: ticket.tenantKind,
    ticketStatus: ticket.status,
    ...access,
  });
  return (
    <div className="flex gap-1.5">
      {access.canManageCustomers ? <CustomerFileLink userId={ticket.createdById} /> : null}
      {enterAccount === null ? null : (
        <EnterAccountButton userId={ticket.createdById} action={enterAccount} />
      )}
      <PanelAction label="Copiar e-mail">
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Copiar e-mail do cliente"
          onClick={() => void copyToClipboard(ticket.createdByEmail, "E-mail copiado")}
        >
          <Icon icon={CopyIcon} aria-hidden="true" />
        </Button>
      </PanelAction>
    </div>
  );
}

function CustomerCard({
  ticket,
  access,
}: {
  ticket: TicketThread["ticket"];
  access: CustomerAccess;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <UserAvatar
          name={ticket.createdByName}
          image={ticket.createdByImage}
          className="size-10 text-sm"
        />
        <div className="min-w-0">
          <p className="truncate font-medium">{ticket.createdByName}</p>
          <p className="truncate text-xs text-muted-foreground">{ticket.tenantName}</p>
        </div>
      </div>
      <p className="truncate text-sm text-muted-foreground">{ticket.createdByEmail}</p>
      <CustomerActions ticket={ticket} access={access} />
    </div>
  );
}

/** The store's other tickets, newest first; a link to the whole list when there are more. */
function RelatedTicketsPanel({
  tenantName,
  tickets,
  total,
}: {
  tenantName: string;
  tickets: readonly TicketSummary[];
  total: number;
}) {
  if (tickets.length === 0) {
    return null;
  }
  return (
    <AdminPanel
      title="Outros chamados da loja"
      count={total}
      flush
      {...(total > tickets.length
        ? {
            actions: (
              <Link
                to="/admin/chamados"
                search={{ query: tenantName }}
                className={buttonVariants({ variant: "ghost", size: "xs" })}
              >
                Ver todos
              </Link>
            ),
          }
        : {})}
    >
      <AdminRows label="Outros chamados da loja">
        {tickets.map((ticket) => (
          <li key={ticket.id}>
            <Link
              to="/admin/chamados/$ticketId"
              params={{ ticketId: ticket.id }}
              className="block space-y-1.5 px-5 py-3 outline-none transition-colors hover:bg-muted/60 focus-visible:bg-muted/60"
            >
              <span className="line-clamp-1 text-sm font-medium">{ticket.subject}</span>
              <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <TicketStateStatus status={ticket.status} />
                <SmartDate date={ticket.updatedAt} />
              </span>
            </Link>
          </li>
        ))}
      </AdminRows>
    </AdminPanel>
  );
}

/**
 * Who opened the ticket, their billing address (and phone for admins) and shortcuts to act on
 * their account; then the store's other tickets in a panel of their own.
 */
export function TicketCustomerPanel({
  ticket,
  contact,
  relatedTickets,
  relatedTotal,
  access,
}: {
  ticket: TicketThread["ticket"];
  contact: StaffCustomerContact;
  relatedTickets: readonly TicketSummary[];
  relatedTotal: number;
  access: CustomerAccess;
}) {
  return (
    <>
      <AdminPanel title="Cliente" label="Contexto do cliente">
        <div className="space-y-5">
          <CustomerCard ticket={ticket} access={access} />
          <CustomerContactDetails contact={contact} />
        </div>
      </AdminPanel>
      <RelatedTicketsPanel
        tenantName={ticket.tenantName}
        tickets={relatedTickets}
        total={relatedTotal}
      />
    </>
  );
}
