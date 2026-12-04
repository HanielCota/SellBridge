import type { AuditEntry } from "@sellbridge/database/repositories";
import type { UseQueryResult } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ADMIN_TONE_DOT, type AdminTone } from "@/components/admin-console/admin-tone";
import { PaginationBar } from "@/components/data/pagination-bar";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { Icon } from "@/components/icons/icon";
import { AltArrowRightIcon, HistoryIcon } from "@/components/icons/solar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AUDIT_SOURCE_LABELS,
  auditActorLabel,
  describeAuditEntry,
  describeVisit,
  visitSpanLabel,
} from "@/features/admin-audit/audit-copy";
import type { AuditListData } from "@/features/admin-audit/audit.queries";
import {
  auditRowDate,
  groupAuditByDay,
  mergeVisits,
  type AuditDay,
  type AuditRow,
  type AuditVisit,
} from "@/features/admin-audit/audit-timeline";
import { useNow } from "@/hooks/use-now";
import { errorMessage } from "@/lib/errors";
import { initials } from "@/lib/initials";
import { formatClock } from "@/lib/relative-time";
import { AuditDetailSheet } from "./audit-detail-sheet";
import { AuditSubject } from "./audit-subject";

/** Each area keeps its own dot, so the "Tudo" tab reads by area at a glance. */
const SOURCE_TONES: Record<AuditEntry["source"], AdminTone> = {
  account: "info",
  catalog: "success",
  support: "warning",
};

const ROW_GRID =
  "grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-4 gap-y-1 md:grid-cols-[3.5rem_10rem_minmax(0,1.3fr)_minmax(12rem,0.7fr)_1.5rem]";

function rowEntry(row: AuditRow): AuditEntry {
  return row.kind === "visit" ? row.start : row.entry;
}

function AreaDot({ entry }: { entry: AuditEntry }) {
  return (
    <span className="flex w-fit items-center gap-1.5 text-footnote text-muted-foreground">
      <span
        aria-hidden="true"
        className={`size-2 rounded-full ${ADMIN_TONE_DOT[SOURCE_TONES[entry.source]]}`}
      />
      {AUDIT_SOURCE_LABELS[entry.source]}
    </span>
  );
}

/** The person filter in one click: a name in the list shows only that person's actions. */
interface ActorFilter {
  /** The person already filtered, whose name needs no shortcut. */
  active: string | undefined;
  onPick: (actorId: string) => void;
}

function WhoName({
  entry,
  name,
  filter,
}: {
  entry: AuditEntry;
  name: string;
  filter: ActorFilter;
}) {
  const actorId = entry.actorId;
  if (actorId === null || entry.actorName === null || actorId === filter.active) {
    return (
      <span className={entry.actorName === null ? "truncate text-muted-foreground" : "truncate"}>
        {name}
      </span>
    );
  }
  const hint = `Ver só as ações de ${name}`;
  return (
    <button
      type="button"
      onClick={() => filter.onPick(actorId)}
      aria-label={hint}
      title={hint}
      className="truncate rounded-sm text-left underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {name}
    </button>
  );
}

function Who({ entry, filter }: { entry: AuditEntry; filter: ActorFilter }) {
  const name = auditActorLabel(entry);
  return (
    <span className="flex min-w-0 items-center gap-2 text-sm">
      <span
        aria-hidden="true"
        className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-[0.6875rem] font-semibold"
      >
        {initials(name)}
      </span>
      <WhoName entry={entry} name={name} filter={filter} />
    </span>
  );
}

/** "11:00 → 11:18 · pelo chamado #6CFB95 · 2 ações lá dentro": one line, the list in the panel. */
function visitLine(row: AuditVisit): string {
  const count = row.actions.length;
  const inside = count === 0 ? "" : ` · ${count} ${count === 1 ? "ação" : "ações"} lá dentro`;
  return `${visitSpanLabel(row)}${inside}`;
}

/**
 * Every row is two lines, so the list keeps one height: the sentence (it opens the side panel)
 * and, under it, the area or the visit's span. What was done inside lives in the panel.
 */
function What({ row, showArea, onOpen }: { row: AuditRow; showArea: boolean; onOpen: () => void }) {
  const title = row.kind === "visit" ? describeVisit(row) : describeAuditEntry(row.entry);
  return (
    <span className="block min-w-0 space-y-1">
      <button
        type="button"
        onClick={onOpen}
        title={title}
        className="block max-w-full truncate rounded-sm text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {title}
      </button>
      {row.kind === "visit" ? (
        <span className="block truncate text-footnote text-muted-foreground">{visitLine(row)}</span>
      ) : null}
      {showArea && row.kind === "entry" ? <AreaDot entry={row.entry} /> : null}
    </span>
  );
}

function AuditLine({
  row,
  showArea,
  actorFilter,
  onOpen,
}: {
  row: AuditRow;
  showArea: boolean;
  actorFilter: ActorFilter;
  onOpen: () => void;
}) {
  const entry = rowEntry(row);
  return (
    <li className={`${ROW_GRID} items-start px-5 py-3 md:h-[4.625rem] hover:bg-muted/40`}>
      <span className="pt-0.5 text-sm text-muted-foreground tabular-nums">
        {formatClock(auditRowDate(row))}
      </span>
      <span className="col-start-2 md:col-start-auto">
        <Who entry={entry} filter={actorFilter} />
      </span>
      <span className="col-start-2 md:col-start-auto">
        <What row={row} showArea={showArea} onOpen={onOpen} />
      </span>
      <span className="col-start-2 md:col-start-auto">
        <AuditSubject entry={entry} />
      </span>
      <button
        type="button"
        onClick={onOpen}
        aria-label="Ver detalhes"
        className="hidden size-6 place-items-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:grid"
      >
        <Icon icon={AltArrowRightIcon} aria-hidden="true" />
      </button>
    </li>
  );
}

function actionsLabel(count: number): string {
  return `${count} ${count === 1 ? "ação" : "ações"}`;
}

function DaySection({ day, children }: { day: AuditDay; children: ReactNode }) {
  return (
    <section aria-label={day.label}>
      <h3 className="flex items-baseline justify-between border-y bg-muted/50 px-5 py-2 text-footnote font-semibold text-muted-foreground">
        <span>{day.label}</span>
        <span className="font-normal">{actionsLabel(day.rows.length)}</span>
      </h3>
      <ul className="motion-list divide-y">{children}</ul>
    </section>
  );
}

function AuditSkeleton() {
  return (
    <output className="block space-y-3 p-5" aria-label="Carregando auditoria">
      {["a", "b", "c", "d", "e", "f"].map((key) => (
        <div key={key} className="grid grid-cols-[3.5rem_10rem_1.3fr_0.7fr] items-center gap-4">
          <Skeleton className="h-4" />
          <Skeleton className="h-4" />
          <Skeleton className="h-9" />
          <Skeleton className="h-4" />
        </div>
      ))}
    </output>
  );
}

interface AuditEmptyProps {
  data: AuditListData;
  /** "Nenhuma ação de Camila Duarte nos últimos 7 dias", or null without filters. */
  filteredTitle: string | null;
  onClearFilters: () => void;
  onPageChange: (page: number) => void;
}

/** No rows: a page past the end (an old link) offers the way back; otherwise why it is empty. */
function AuditEmpty({ data, filteredTitle, onClearFilters, onPageChange }: AuditEmptyProps) {
  if (data.total > 0) {
    const pages = `${data.totalPages} ${data.totalPages === 1 ? "página" : "páginas"}`;
    return (
      <EmptyState
        bare
        icon={HistoryIcon}
        title="Esta página não existe mais"
        description={`A auditoria tem ${pages} com esses filtros.`}
        action={
          <Button variant="outline" onClick={() => onPageChange(1)}>
            Ir para a primeira página
          </Button>
        }
      />
    );
  }
  if (filteredTitle === null) {
    return (
      <EmptyState
        bare
        icon={HistoryIcon}
        title="Nenhuma ação registrada ainda"
        description="Cada ação da equipe aparece aqui assim que acontecer."
      />
    );
  }
  return (
    <EmptyState
      bare
      icon={HistoryIcon}
      title={filteredTitle}
      description="Escolha um período maior, outra pessoa ou limpe a busca."
      action={
        <Button variant="outline" onClick={onClearFilters}>
          Limpar filtros
        </Button>
      }
    />
  );
}

interface AuditListProps extends Omit<AuditEmptyProps, "data"> {
  query: UseQueryResult<AuditListData>;
  /** Only in "Tudo": the other tabs already say the area. */
  showArea: boolean;
  actorFilter: ActorFilter;
}

export function AuditList({ query, showArea, actorFilter, ...emptyProps }: AuditListProps) {
  const [open, setOpen] = useState<AuditRow | null>(null);
  const now = useNow();
  if (query.isPending) {
    return <AuditSkeleton />;
  }
  if (query.isError) {
    return (
      <div className="p-4">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (query.data.items.length === 0) {
    return <AuditEmpty data={query.data} {...emptyProps} />;
  }
  const days = groupAuditByDay(mergeVisits(query.data.items), now);
  return (
    <div>
      {days.map((day) => (
        <DaySection key={day.key} day={day}>
          {day.rows.map((row) => (
            <AuditLine
              key={row.id}
              row={row}
              showArea={showArea}
              actorFilter={actorFilter}
              onOpen={() => setOpen(row)}
            />
          ))}
        </DaySection>
      ))}
      <PaginationBar
        page={query.data.page}
        totalPages={query.data.totalPages}
        total={query.data.total}
        onPageChange={emptyProps.onPageChange}
      />
      <AuditDetailSheet row={open} onClose={() => setOpen(null)} />
    </div>
  );
}
