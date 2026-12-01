import { CheckCircleIcon, DangerCircleIcon } from "@/components/icons/solar";
import type { ProblemListItem } from "@sellbridge/database/repositories";
import {
  isMoneyProblem,
  PROBLEM_AREA_LABELS,
  PROBLEM_SERVICE_LABELS,
} from "@sellbridge/shared/problem-areas";
import type { InfiniteData, UseInfiniteQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { createServerColumnHelper, DataTable } from "@/components/data/data-table";
import { AdminStatus } from "@/components/admin-console";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { occurrencesLabel, problemWhenLabel } from "@/features/admin-problems/problem-copy";
import {
  isKnownProblemEvent,
  problemTitle,
  sortProblemsForTriage,
} from "@/features/admin-problems/problem-titles";
import { errorMessage } from "@/lib/errors";
import { ProblemRowActions } from "./problem-row-actions";

interface ProblemListPage {
  items: ProblemListItem[];
  nextCursor: string | null;
}

export type ProblemListQuery = UseInfiniteQueryResult<InfiniteData<ProblemListPage>>;

function ProblemWhen({ item }: { item: ProblemListItem }) {
  const lastSeenAt = new Date(item.lastSeenAt);
  return (
    <time dateTime={lastSeenAt.toISOString()} suppressHydrationWarning>
      {problemWhenLabel(lastSeenAt)}
    </time>
  );
}

/** The area, except "Outro" on an event whose sentence already says what it is. */
function AreaTag({ item }: { item: ProblemListItem }) {
  if (item.area === "other" && isKnownProblemEvent(item.event)) {
    return null;
  }
  return <AdminStatus tone="neutral" label={PROBLEM_AREA_LABELS[item.area]} />;
}

/** Open refunds and held payments stay on the list until resolved; the tag says why. */
function MoneyTag({ item }: { item: ProblemListItem }) {
  if (item.resolvedAt !== null || !isMoneyProblem(item.event)) {
    return null;
  }
  return <AdminStatus tone="warning" label="Dinheiro esperando a equipe" />;
}

/** The plain sentence opens the detail: context, history and the money steps. */
function ProblemTitle({ item }: { item: ProblemListItem }) {
  return (
    <Link
      to="/admin/problemas/$problemId"
      params={{ problemId: item.id }}
      className="line-clamp-2 font-medium break-words underline-offset-4 hover:underline"
    >
      {problemTitle(item)}
    </Link>
  );
}

/** "Tarefas em segundo plano · erp.stock_check_failed": where to look in the logs. */
function ProblemWhere({ item }: { item: ProblemListItem }) {
  return (
    <p className="text-footnote text-muted-foreground">
      {PROBLEM_SERVICE_LABELS[item.service]} · <span className="font-mono">{item.event}</span>
    </p>
  );
}

/** The logged message, folded: the developer's words, not the team's. */
function TechnicalDetails({ item }: { item: ProblemListItem }) {
  return (
    <details className="text-footnote text-muted-foreground">
      <summary className="w-fit cursor-pointer rounded-sm outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
        Ver detalhes técnicos
      </summary>
      <p className="mt-1 max-w-2xl font-mono break-words whitespace-pre-wrap">{item.message}</p>
      <p className="mt-1">Primeira vez {problemWhenLabel(new Date(item.firstSeenAt))}</p>
    </details>
  );
}

/** The sentence first, then where it happened, the tags, how often and when last. */
function ProblemSummary({ item }: { item: ProblemListItem }) {
  return (
    <div className="max-w-2xl min-w-72 space-y-1.5">
      <ProblemTitle item={item} />
      <ProblemWhere item={item} />
      <div className="flex flex-wrap items-center gap-2 text-footnote text-muted-foreground">
        <AreaTag item={item} />
        <MoneyTag item={item} />
        <span className="tabular-nums">{occurrencesLabel(item.occurrences)}</span>
        <span aria-hidden="true">·</span>
        <span>
          última <ProblemWhen item={item} />
        </span>
      </div>
      <TechnicalDetails item={item} />
    </div>
  );
}

/** The reseller or supplier the problem was about, linked to their admin page when known. */
function ProblemAccount({ item }: { item: ProblemListItem }) {
  if (item.accountName === null) {
    return <span className="text-sm text-muted-foreground">Nenhum cliente ligado</span>;
  }
  const store =
    item.storeName === null ? null : (
      <span className="block text-footnote text-muted-foreground">Loja {item.storeName}</span>
    );
  if (item.accountUserId === null) {
    return (
      <span className="text-sm">
        {item.accountName}
        {store}
      </span>
    );
  }
  return (
    <span className="text-sm">
      <Link
        to="/admin/clientes/$userId"
        params={{ userId: item.accountUserId }}
        className="font-medium underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
      >
        {item.accountName}
      </Link>
      {store}
    </span>
  );
}

const columnHelper = createServerColumnHelper<ProblemListItem>();
const columns = columnHelper.columns([
  columnHelper.display({
    id: "problem",
    header: "Problema",
    cell: (info) => <ProblemSummary item={info.row.original} />,
  }),
  columnHelper.display({
    id: "account",
    header: "Cliente afetado",
    cell: (info) => <ProblemAccount item={info.row.original} />,
  }),
  columnHelper.display({
    id: "actions",
    header: () => <span className="sr-only">Ações</span>,
    cell: (info) => (
      <ProblemRowActions item={info.row.original} title={problemTitle(info.row.original)} />
    ),
  }),
]);

function MobileProblemRow({ row }: { row: ProblemListItem }) {
  return (
    <div className="space-y-3">
      <ProblemSummary item={row} />
      <ProblemAccount item={row} />
      <ProblemRowActions item={row} title={problemTitle(row)} />
    </div>
  );
}

/** Same rows and columns as the loaded table, so the page does not jump when data arrives. */
function ProblemSkeleton() {
  return (
    <output className="block space-y-3 p-5" aria-label="Carregando problemas">
      {["a", "b", "c", "d", "e"].map((key) => (
        <div key={key} className="grid grid-cols-[1fr_9rem_11rem] items-center gap-4">
          <Skeleton className="h-11" />
          <Skeleton className="h-4" />
          <Skeleton className="h-4" />
        </div>
      ))}
    </output>
  );
}

interface ProblemListProps {
  query: ProblemListQuery;
  showingResolved: boolean;
  filtered: boolean;
  /** "nos últimos 7 dias": the empty state says which period it looked at. */
  periodPhrase: string;
  onClearFilters: () => void;
}

function ProblemEmpty({
  showingResolved,
  filtered,
  periodPhrase,
  onClearFilters,
}: Omit<ProblemListProps, "query">) {
  if (filtered) {
    return (
      <EmptyState
        bare
        icon={DangerCircleIcon}
        title={`Nada nesta área ${periodPhrase}`}
        description="Veja todas as áreas ou escolha um período maior."
        action={
          <Button variant="outline" onClick={onClearFilters}>
            Ver todas as áreas
          </Button>
        }
      />
    );
  }
  if (showingResolved) {
    return (
      <EmptyState
        bare
        icon={CheckCircleIcon}
        title={`Nenhum problema resolvido ${periodPhrase}`}
        description="Os problemas que a equipe marcar como resolvidos aparecem aqui."
      />
    );
  }
  return (
    <EmptyState
      bare
      icon={CheckCircleIcon}
      title={`Nenhum problema em aberto ${periodPhrase}`}
      description="Quando o site registrar um erro, ele aparece aqui com o que estava acontecendo."
    />
  );
}

/** What the list footer needs from the query to offer older problems. */
interface OlderProblems {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => Promise<unknown>;
}

function LoadMore({ older }: { older: OlderProblems }) {
  return (
    <div className="flex justify-center">
      <Button
        variant="outline"
        disabled={older.isFetchingNextPage}
        onClick={() => void older.fetchNextPage()}
      >
        {older.isFetchingNextPage ? "Carregando..." : "Mostrar mais antigos"}
      </Button>
    </div>
  );
}

/**
 * The table footer: "Mostrar mais antigos" while older problems remain, nothing otherwise. The
 * table draws a footer strip for anything it is given, so "nothing" must be null, not an element.
 */
export function problemListFooter(older: OlderProblems): ReactNode {
  if (older.hasNextPage) {
    return <LoadMore older={older} />;
  }
  return null;
}

export function ProblemList({
  query,
  showingResolved,
  filtered,
  periodPhrase,
  onClearFilters,
}: ProblemListProps) {
  if (query.isPending) {
    return <ProblemSkeleton />;
  }
  if (query.isError) {
    return (
      <div className="p-4">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const items = sortProblemsForTriage(query.data.pages.flatMap((page) => page.items));
  if (items.length === 0) {
    return (
      <ProblemEmpty
        showingResolved={showingResolved}
        filtered={filtered}
        periodPhrase={periodPhrase}
        onClearFilters={onClearFilters}
      />
    );
  }
  return (
    <DataTable
      columns={columns}
      data={items}
      getRowId={(row) => row.id}
      caption="Problemas registrados"
      bare
      renderMobileRow={(row) => <MobileProblemRow row={row} />}
      footer={problemListFooter(query)}
    />
  );
}
