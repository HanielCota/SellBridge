import { AltArrowRightIcon } from "@/components/icons/solar";
import type { ConversationSummary } from "@sellbridge/database/repositories";
import {
  CONVERSATION_STATUS_LABELS,
  SUPPLIER_CONVERSATION_TOPIC_LABELS,
  type ConversationSide,
} from "@sellbridge/shared/supplier-conversation-topics";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SmartDate } from "@/components/data/smart-date";
import { Icon } from "@/components/icons/icon";
import { SupplierConversationActions } from "@/components/supplier-support/supplier-conversation-actions";
import { supportListClass, UnreadTag } from "@/components/support/ticket-list";
import { TicketStatusBadge } from "@/components/support/ticket-status-badge";
import { cn } from "@/lib/utils";

/** Who the conversation is with, in the reader's terms: the brand for a store, the store for a brand. */
function counterpartLine(row: ConversationSummary, side: ConversationSide): string {
  const store = row.storeName ?? "Loja";
  if (side === "reseller") {
    return `${store} · ${row.supplierName ?? "Fornecedor"}`;
  }
  return `${store} · ${row.resellerName}`;
}

function topicLabel(row: ConversationSummary): string {
  return row.topic === null ? "Conversa" : SUPPLIER_CONVERSATION_TOPIC_LABELS[row.topic];
}

/** "Cancelamento · Pedido 2000123": what it is about, with the order the supplier looks up. */
function aboutLine(row: ConversationSummary): ReactNode {
  if (row.order === null) {
    return topicLabel(row);
  }
  return (
    <>
      {topicLabel(row)} ·{" "}
      <span className="whitespace-nowrap">Pedido {row.order.externalOrderId}</span>
    </>
  );
}

/**
 * The row's right side: the supplier's shortcuts while it is open (the queue tab already says
 * where it stands), otherwise the situation.
 */
function RowEnd({ row, side }: { row: ConversationSummary; side: ConversationSide }) {
  if (side === "supplier" && row.status !== "closed") {
    return (
      <SupplierConversationActions
        conversation={row}
        size="compact"
        className="relative z-10 shrink-0 flex-nowrap justify-end"
      />
    );
  }
  return (
    <span className="shrink-0 max-sm:hidden">
      <TicketStatusBadge status={row.status} labels={CONVERSATION_STATUS_LABELS[side]} />
    </span>
  );
}

/**
 * One conversation as one row, the same as the SellBridge tickets beside it: the subject (bold
 * while a message waits unread), who and what under it, the situation on the right. The whole
 * row opens it; the supplier's shortcuts sit above that link so they stay their own buttons.
 */
function ConversationRow({ row, side }: { row: ConversationSummary; side: ConversationSide }) {
  return (
    <li className="relative flex items-center gap-4 px-5 py-4 has-[a[data-row-link]:hover]:bg-muted/50 has-[a[data-row-link]:focus-visible]:bg-muted/50">
      <span className="min-w-0 flex-1 space-y-1">
        <Link
          to="/suporte/conversas/$ticketId"
          params={{ ticketId: row.id }}
          data-row-link=""
          className={cn(
            "block wrap-anywhere outline-none after:absolute after:inset-0 after:content-['']",
            row.hasUnread ? "font-semibold" : "font-medium",
          )}
        >
          {row.subject}
        </Link>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <span>
            {counterpartLine(row, side)} · {aboutLine(row)}
          </span>
          <span aria-hidden="true">·</span>
          <SmartDate date={row.updatedAt} />
          {row.hasUnread ? <UnreadTag>Mensagem nova</UnreadTag> : null}
        </span>
      </span>
      <RowEnd row={row} side={side} />
      <Icon
        icon={AltArrowRightIcon}
        className="size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
    </li>
  );
}

/** The conversations as a list of rows in one card, then the pages, like the SellBridge tab. */
export function ConversationList({
  side,
  page,
  stale = false,
  onPageChange,
}: {
  side: ConversationSide;
  page: { items: ConversationSummary[]; page: number; totalPages: number; total: number };
  /** The rows of the previous page or filter, shown while the new ones load. */
  stale?: boolean;
  onPageChange: (page: number) => void;
}) {
  return (
    <div className="space-y-4">
      <ul
        key={page.items.map((row) => row.id).join()}
        aria-label={
          side === "reseller" ? "Suas conversas com fornecedores" : "Conversas de revendedores"
        }
        className={supportListClass(stale)}
      >
        {page.items.map((row) => (
          <ConversationRow key={row.id} row={row} side={side} />
        ))}
      </ul>
      <PaginationBar
        page={page.page}
        totalPages={page.totalPages}
        total={page.total}
        onPageChange={onPageChange}
      />
    </div>
  );
}
