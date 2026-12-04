import { InboxIcon } from "@/components/icons/solar";
import type { StaffTicketSummary } from "@sellbridge/database/repositories";
import { CONVERSATION_STATUS_LABELS } from "@sellbridge/shared/supplier-conversation-topics";
import type { TicketQueue } from "@sellbridge/shared/schemas";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { createServerColumnHelper, DataTable } from "@/components/data/data-table";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SmartDate } from "@/components/data/smart-date";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { TERM_HINTS } from "@/components/icons/action-icons";
import {
  TicketCategoryLabel,
  UnreadSubject,
  unreadSubjectClass,
} from "@/components/support/ticket-badges";
import { Button } from "@/components/ui/button";
import { HintedText } from "@/components/ui/hint";
import { Skeleton } from "@/components/ui/skeleton";
import type { staffListTickets } from "@/features/support/support.functions";
import { REQUESTER_KIND_LABELS } from "@/features/support/ticket-audience";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { TicketDeadlineStatus, TicketPriorityStatus, TicketStateStatus } from "./ticket-statuses";

type TicketListPage = Awaited<ReturnType<typeof staffListTickets>>;

const UNREAD_LABEL = "Mensagem nova";

/**
 * A closed ticket asks nothing of the team: its last message is history, not a to-do. Nor does a
 * supplier conversation, which the supplier answers.
 */
function showsUnread(ticket: StaffTicketSummary): boolean {
  return ticket.hasUnread && ticket.status !== "closed" && ticket.audience === "platform";
}

function TicketSubjectCell({ ticket }: { ticket: StaffTicketSummary }) {
  const unread = showsUnread(ticket);
  return (
    <UnreadSubject unread={unread} label={UNREAD_LABEL} hanging>
      {/* A long subject (order numbers and all) wraps to two lines instead of widening the table;
          the rest shows on hover. */}
      <div className="min-w-48 space-y-0.5 wrap-anywhere whitespace-normal">
        <Link
          to="/admin/chamados/$ticketId"
          params={{ ticketId: ticket.id }}
          title={ticket.subject}
          className={cn(
            unreadSubjectClass(unread),
            "line-clamp-2 underline-offset-4 hover:underline",
          )}
        >
          {ticket.subject}
        </Link>
        <p className="flex flex-wrap items-center gap-x-2 text-footnote text-muted-foreground">
          <TicketCategoryLabel category={ticket.category} kind={ticket.tenantKind} />
          {ticket.supplierName === null ? null : <span>Para {ticket.supplierName}</span>}
        </p>
      </div>
    </UnreadSubject>
  );
}

/** The state and, while the team owes an answer, the deadline under it. */
function TicketSituationCell({ ticket }: { ticket: StaffTicketSummary }) {
  // A supplier conversation waits for the supplier: no team deadline applies to it.
  if (ticket.audience === "supplier") {
    return (
      <TicketStateStatus status={ticket.status} labels={CONVERSATION_STATUS_LABELS.reseller} />
    );
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <TicketStateStatus status={ticket.status} />
      <TicketDeadlineStatus
        status={ticket.status}
        priority={ticket.priority}
        awaitingSince={ticket.awaitingSince}
      />
    </div>
  );
}

/**
 * Who opened it: the name, then the kind and e-mail, one line each. A long name or e-mail ends in
 * "…" instead of breaking mid-word, so every row keeps one height; the full text shows on hover.
 */
function TicketClientCell({ ticket }: { ticket: StaffTicketSummary }) {
  const detail = `${REQUESTER_KIND_LABELS[ticket.tenantKind]} · ${ticket.createdByEmail}`;
  return (
    <div className="w-32 space-y-0.5 2xl:w-64">
      <p className="truncate" title={ticket.tenantName}>
        {ticket.tenantName}
      </p>
      <p className="truncate text-footnote text-muted-foreground" title={detail}>
        {detail}
      </p>
    </div>
  );
}

const columnHelper = createServerColumnHelper<StaffTicketSummary>();
const columns = columnHelper.columns([
  columnHelper.accessor("subject", {
    header: "Assunto",
    cell: (info) => <TicketSubjectCell ticket={info.row.original} />,
  }),
  columnHelper.accessor("tenantName", {
    header: "Cliente",
    cell: (info) => <TicketClientCell ticket={info.row.original} />,
  }),
  columnHelper.display({
    id: "situation",
    header: "Situação",
    cell: (info) => <TicketSituationCell ticket={info.row.original} />,
  }),
  columnHelper.accessor("priority", {
    header: () => (
      <HintedText label={TERM_HINTS.ticketPriority} className="hinted-term">
        Prioridade
      </HintedText>
    ),
    cell: (info) => <TicketPriorityStatus priority={info.getValue()} />,
  }),
  columnHelper.accessor("assigneeName", {
    header: "Responsável",
    cell: (info) =>
      info.getValue() ?? <span className="text-muted-foreground">Sem responsável</span>,
  }),
  columnHelper.accessor("updatedAt", {
    header: "Atualizado",
    cell: (info) => (
      <SmartDate date={info.getValue()} className="whitespace-nowrap text-muted-foreground" />
    ),
  }),
]);

function MobileTicketRow({ row }: { row: StaffTicketSummary }) {
  const unread = showsUnread(row);
  return (
    <Link to="/admin/chamados/$ticketId" params={{ ticketId: row.id }} className="block">
      <UnreadSubject unread={unread} label={UNREAD_LABEL}>
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-3">
            <p className={cn("min-w-0", unreadSubjectClass(unread))}>{row.subject}</p>
            <TicketPriorityStatus priority={row.priority} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <TicketSituationCell ticket={row} />
          </div>
          <p className="truncate text-sm text-muted-foreground">
            {row.tenantName} · {REQUESTER_KIND_LABELS[row.tenantKind]} ·{" "}
            {row.assigneeName ?? "Sem responsável"} · <SmartDate date={row.updatedAt} />
          </p>
        </div>
      </UnreadSubject>
    </Link>
  );
}

const EMPTY_QUEUE_TEXT: Record<TicketQueue, { title: string; description: string }> = {
  unassigned: {
    title: "Nenhum chamado esperando alguém",
    description: "Todo chamado em aberto já tem um responsável.",
  },
  mine: {
    title: "Sua caixa está vazia",
    description: "Pegue um chamado na fila “Sem responsável” para começar.",
  },
  overdue: {
    title: "Nada atrasado",
    description: "Todos os chamados estão dentro do prazo de resposta.",
  },
  all: {
    title: "Nenhum chamado",
    description: "Os chamados abertos por revendedores e fornecedores aparecem aqui.",
  },
  suppliers: {
    title: "Nenhuma conversa entre revendedor e fornecedor",
    description:
      "As conversas aparecem aqui para a equipe acompanhar. Quem responde é o fornecedor.",
  },
};

/** Same rows and columns as the loaded table, so the page does not jump when data arrives. */
function TicketTableSkeleton() {
  return (
    <output className="block space-y-3 p-5" aria-label="Carregando chamados">
      {["a", "b", "c", "d", "e", "f"].map((key) => (
        <div key={key} className="grid grid-cols-[1fr_10rem_8rem_6rem] items-center gap-4">
          <Skeleton className="h-9" />
          <Skeleton className="h-4" />
          <Skeleton className="h-6" />
          <Skeleton className="h-4" />
        </div>
      ))}
    </output>
  );
}

interface TicketTableProps {
  query: UseQueryResult<TicketListPage>;
  queue: TicketQueue;
  filtered: boolean;
  onClearFilters: () => void;
  onPageChange: (page: number) => void;
}

function TicketTableEmpty({
  queue,
  filtered,
  onClearFilters,
}: Pick<TicketTableProps, "queue" | "filtered" | "onClearFilters">) {
  if (filtered) {
    return (
      <EmptyState
        bare
        icon={InboxIcon}
        title="Nenhum chamado com esses filtros"
        description="Tire um filtro ou mude o que digitou."
        action={
          <Button variant="outline" onClick={onClearFilters}>
            Limpar filtros
          </Button>
        }
      />
    );
  }
  const text = EMPTY_QUEUE_TEXT[queue];
  return <EmptyState bare icon={InboxIcon} title={text.title} description={text.description} />;
}

/** The queue's tickets inside a flush panel: loading, error and empty states included. */
export function TicketTable({
  query,
  queue,
  filtered,
  onClearFilters,
  onPageChange,
}: TicketTableProps) {
  if (query.isPending) {
    return <TicketTableSkeleton />;
  }
  if (query.isError) {
    return (
      <div className="p-4">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (query.data.items.length === 0) {
    return <TicketTableEmpty queue={queue} filtered={filtered} onClearFilters={onClearFilters} />;
  }
  return (
    // While a new filter loads, the previous rows stay but dim, so the change reads as pending.
    <div
      className={cn("transition-opacity", query.isPlaceholderData && "opacity-60")}
      aria-busy={query.isPlaceholderData}
    >
      <DataTable
        columns={columns}
        data={query.data.items}
        getRowId={(row) => row.id}
        caption="Chamados de revendedores e fornecedores"
        bare
        renderMobileRow={(row) => <MobileTicketRow row={row} />}
        footer={
          <PaginationBar
            page={query.data.page}
            totalPages={query.data.totalPages}
            total={query.data.total}
            onPageChange={onPageChange}
          />
        }
      />
    </div>
  );
}
