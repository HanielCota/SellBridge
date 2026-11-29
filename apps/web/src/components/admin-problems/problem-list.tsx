import { CheckCircleIcon, DangerCircleIcon } from "@/components/icons/solar";
import type { ProblemListItem } from "@sellbridge/database/repositories";
import { isMoneyProblem, PROBLEM_AREA_LABELS } from "@sellbridge/shared/problem-areas";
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
import { errorMessage } from "@/lib/errors";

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

function AreaTag({ item }: { item: ProblemListItem }) {
  return <AdminStatus tone="neutral" label={PROBLEM_AREA_LABELS[item.area]} />;
}

/** Open refunds and held payments stay on the list until resolved; the tag says why. */
function MoneyTag({ item }: { item: ProblemListItem }) {
  if (item.resolvedAt !== null || !isMoneyProblem(item.event)) {
    return null;
  }
  return <AdminStatus tone="warning" label="Dinheiro esperando a equipe" />;
}

/** The message opens the detail: the whole problem, its context and "Marcar como resolvido". */
function ProblemMessage({ item }: { item: ProblemListItem }) {
  return (
    <Link
      to="/admin/problemas/$problemId"
      params={{ problemId: item.id }}
      className="line-clamp-2 font-medium break-words underline-offset-4 hover:underline"
    >
      {item.message}
    </Link>
  );
}

/** The reseller or supplier the problem was about, linked to their admin page when known. */
function ProblemAccount({ item }: { item: ProblemListItem }) {
  if (item.accountName === null) {
    return <span className="text-sm text-muted-foreground">Sem conta ligada</span>;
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

/** The message first, with the area and when it last happened under it. */
function ProblemSummary({ item }: { item: ProblemListItem }) {
  return (
    <div className="max-w-2xl min-w-72 space-y-1.5">
      <ProblemMessage item={item} />
      <div className="flex flex-wrap items-center gap-2 text-footnote text-muted-foreground">
        <AreaTag item={item} />
        <MoneyTag item={item} />
        <ProblemWhen item={item} />
      </div>
    </div>
  );
}

const columnHelper = createServerColumnHelper<ProblemListItem>();
const columns = columnHelper.columns([
  columnHelper.accessor("message", {
    header: "Problema",
    cell: (info) => <ProblemSummary item={info.row.original} />,
  }),
  columnHelper.accessor("occurrences", {
    header: () => <span className="block text-right">Repetições</span>,
    cell: (info) => (
      <span className="block text-right text-sm whitespace-nowrap tabular-nums">
        {occurrencesLabel(info.getValue())}
      </span>
    ),
  }),
  columnHelper.display({
    id: "account",
    header: "Conta",
    cell: (info) => <ProblemAccount item={info.row.original} />,
  }),
]);

function MobileProblemRow({ row }: { row: ProblemListItem }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <AreaTag item={row} />
          <MoneyTag item={row} />
        </div>
        <span className="text-sm text-muted-foreground tabular-nums">
          {occurrencesLabel(row.occurrences)}
        </span>
      </div>
      <ProblemMessage item={row} />
      <p className="text-sm text-muted-foreground">
        <ProblemWhen item={row} />
      </p>
      <ProblemAccount item={row} />
    </div>
  );
}

/** Same rows and columns as the loaded table, so the page does not jump when data arrives. */
function ProblemSkeleton() {
  return (
    <output className="block space-y-3 p-5" aria-label="Carregando problemas">
      {["a", "b", "c", "d", "e"].map((key) => (
        <div key={key} className="grid grid-cols-[1fr_5rem_9rem] items-center gap-4">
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
  const items = query.data.pages.flatMap((page) => page.items);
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
