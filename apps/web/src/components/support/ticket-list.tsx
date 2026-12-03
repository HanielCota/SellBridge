import { AltArrowRightIcon } from "@/components/icons/solar";
import type { TicketSummary } from "@sellbridge/database/repositories";
import type { ProfileKind } from "@sellbridge/shared/profile-kind";
import { Link } from "@tanstack/react-router";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SmartDate } from "@/components/data/smart-date";
import { Icon } from "@/components/icons/icon";
import { TicketCategoryLabel } from "@/components/support/ticket-badges";
import { TicketStatusBadge } from "@/components/support/ticket-status-badge";
import {
  CUSTOMER_TICKET_STATUS_LABELS,
  showsNewReplyTag,
} from "@/features/support/customer-ticket-state";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface TicketPage {
  items: TicketSummary[];
  page: number;
  totalPages: number;
  total: number;
}

/** Something the reader has not read yet: a dot and a word, so it is not color alone. */
export function UnreadTag({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-text">
      <span aria-hidden="true" className="size-2 rounded-full bg-brand" />
      {children}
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
            <span className="w-full sm:hidden">
              <TicketStatusBadge status={ticket.status} labels={CUSTOMER_TICKET_STATUS_LABELS} />
            </span>
            <TicketCategoryLabel category={ticket.category} kind={kind} />
            <span aria-hidden="true">·</span>
            <SmartDate date={ticket.updatedAt} />
            {showsNewReplyTag(ticket) ? <UnreadTag>Resposta nova</UnreadTag> : null}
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

const SKELETON_ROWS = ["a", "b", "c", "d"];

/** A list of tickets or conversations in its own shape while it loads. */
export function SupportListSkeleton({ label }: { label: string }) {
  return (
    <output
      aria-label={label}
      className="surface-card block divide-y divide-border overflow-hidden rounded-3xl bg-card"
    >
      {SKELETON_ROWS.map((key) => (
        <div key={key} className="flex items-center gap-4 px-5 py-4">
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-56 max-w-full" />
            <Skeleton className="h-3.5 w-72 max-w-full" />
          </div>
          <Skeleton className="h-4 w-28 max-sm:hidden" />
          <Skeleton className="size-4 rounded-sm" />
        </div>
      ))}
    </output>
  );
}

/**
 * The classes of a list card: its rows enter one after another, and the old rows dim while a new
 * page or filter loads (the new set enters again, keyed by its rows).
 */
export function supportListClass(stale: boolean): string {
  return cn(
    "motion-list surface-card divide-y divide-border overflow-hidden rounded-3xl bg-card transition-opacity motion-reduce:transition-none",
    stale && "opacity-60",
  );
}

/** The customer's tickets as a list of rows in one card, then the pages. */
export function TicketList({
  tickets,
  kind,
  stale = false,
  onPageChange,
}: {
  tickets: TicketPage;
  kind: ProfileKind;
  /** The rows of the previous page or filter, shown while the new ones load. */
  stale?: boolean;
  onPageChange: (page: number) => void;
}) {
  return (
    <div className="space-y-4">
      <ul
        key={tickets.items.map((ticket) => ticket.id).join()}
        aria-label="Seus chamados de suporte"
        className={supportListClass(stale)}
      >
        {tickets.items.map((ticket) => (
          <TicketRow key={ticket.id} ticket={ticket} kind={kind} />
        ))}
      </ul>
      <PaginationBar
        page={tickets.page}
        totalPages={tickets.totalPages}
        total={tickets.total}
        onPageChange={onPageChange}
      />
    </div>
  );
}
