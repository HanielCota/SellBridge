import { AltArrowRightIcon } from "@/components/icons/solar";
import type { TicketSummary } from "@sellbridge/database/repositories";
import type { ProfileKind } from "@sellbridge/shared/profile-kind";
import { Link } from "@tanstack/react-router";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SmartDate } from "@/components/data/smart-date";
import { Icon } from "@/components/icons/icon";
import { TicketCategoryLabel } from "@/components/support/ticket-badges";
import { TicketStatusBadge } from "@/components/support/ticket-status-badge";
import { CUSTOMER_TICKET_STATUS_LABELS } from "@/features/support/customer-ticket-state";
import { cn } from "@/lib/utils";

export interface TicketPage {
  items: TicketSummary[];
  page: number;
  totalPages: number;
  total: number;
}

/** A reply the customer has not read yet: a dot and a word, so it is not color alone. */
function NewReplyTag() {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-text">
      <span aria-hidden="true" className="size-2 rounded-full bg-brand" />
      Resposta nova
    </span>
  );
}

/**
 * One ticket as one row that opens it: the subject (bold while a reply waits unread), the topic
 * and the last change under it, the situation on the right.
 */
function TicketRow({ ticket, kind }: { ticket: TicketSummary; kind: ProfileKind }) {
  return (
    <li>
      <Link
        to="/suporte/$ticketId"
        params={{ ticketId: ticket.id }}
        className="flex items-center gap-4 px-5 py-4 outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:ring-inset"
      >
        <span className="min-w-0 flex-1 space-y-1">
          <span
            className={cn(
              "block wrap-anywhere",
              ticket.hasUnread ? "font-semibold" : "font-medium",
            )}
          >
            {ticket.subject}
          </span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <TicketCategoryLabel category={ticket.category} kind={kind} />
            <span aria-hidden="true">·</span>
            <SmartDate date={ticket.updatedAt} />
            {ticket.hasUnread ? <NewReplyTag /> : null}
          </span>
        </span>
        <span className="shrink-0 max-sm:hidden">
          <TicketStatusBadge status={ticket.status} labels={CUSTOMER_TICKET_STATUS_LABELS} />
        </span>
        <Icon
          icon={AltArrowRightIcon}
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}

/** The customer's tickets as a list of rows in one card, then the pages. */
export function TicketList({
  tickets,
  kind,
  onPageChange,
}: {
  tickets: TicketPage;
  kind: ProfileKind;
  onPageChange: (page: number) => void;
}) {
  return (
    <div className="space-y-4">
      <ul
        aria-label="Seus chamados de suporte"
        className="surface-card divide-y divide-border overflow-hidden rounded-3xl bg-card"
      >
        {tickets.items.map((ticket) => (
          <TicketRow key={ticket.id} ticket={ticket} kind={kind} />
        ))}
      </ul>
      <PaginationBar
        page={tickets.page}
        totalPages={tickets.totalPages}
        total={tickets.total}
        itemLabel={{ one: "chamado", other: "chamados" }}
        onPageChange={onPageChange}
      />
    </div>
  );
}
