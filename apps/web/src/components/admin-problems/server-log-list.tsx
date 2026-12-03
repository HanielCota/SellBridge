import { CopyIcon, DocumentTextIcon } from "@/components/icons/solar";
import type { ServerLogRow } from "@sellbridge/database/repositories";
import { REPORT_TIME_ZONE } from "@sellbridge/shared/period-range";
import { STORED_LOG_LEVEL_LABELS, type StoredLogLevel } from "@sellbridge/shared/server-logs";
import type { InfiniteData, UseInfiniteQueryResult } from "@tanstack/react-query";
import { toast } from "sonner";
import { AdminStatus, type AdminTone } from "@/components/admin-console";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { serverLogDetails, serverLogSummary } from "@/features/admin-problems/server-log-line";
import { errorMessage } from "@/lib/errors";
import { problemListFooter } from "./problem-list";

/** A row as the server function sends it: the time travels as ISO text. */
export type ServerLogItem = Omit<ServerLogRow, "loggedAt"> & { loggedAt: string };

interface ServerLogPage {
  items: ServerLogItem[];
  nextCursor: string | null;
}

export type ServerLogListQuery = UseInfiniteQueryResult<InfiniteData<ServerLogPage>>;

const LEVEL_TONES: Readonly<Record<StoredLogLevel, AdminTone>> = {
  error: "danger",
  warn: "warning",
  info: "neutral",
};

/** "Robô" is what the team calls the worker; "Site" is the web app. */
export const SERVER_LOG_SERVICE_LABELS = { web: "Site", worker: "Robô" } as const;

const exactTime = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZone: REPORT_TIME_ZONE,
});

function LoggedAt({ value }: { value: string }) {
  const date = new Date(value);
  return (
    <time
      dateTime={value}
      className="shrink-0 font-mono text-footnote text-muted-foreground tabular-nums"
      suppressHydrationWarning
    >
      {exactTime.format(date).replace(",", "")}
    </time>
  );
}

async function copyEntry(details: string) {
  try {
    await navigator.clipboard.writeText(details);
    toast.success("Registro copiado", { id: "clipboard-copied" });
  } catch {
    toast.error("Não deu para copiar. Marque o texto e copie à mão.");
  }
}

export interface ServerLogActions {
  /** Shows only this event's entries. */
  onShowEvent: (event: string) => void;
  /** Shows every entry of the same request or job, start to end. */
  onShowTrace: (traceId: string) => void;
}

function EntryActions({ item, actions }: { item: ServerLogItem; actions: ServerLogActions }) {
  const details = serverLogDetails(item.line);
  const traceId = item.traceId;
  return (
    <div className="flex flex-wrap gap-2">
      {traceId === null ? null : (
        <Button variant="outline" size="sm" onClick={() => actions.onShowTrace(traceId)}>
          Ver o caminho completo
        </Button>
      )}
      <Button variant="outline" size="sm" onClick={() => actions.onShowEvent(item.event)}>
        Só este evento
      </Button>
      <Button variant="outline" size="sm" onClick={() => void copyEntry(details)}>
        <Icon icon={CopyIcon} aria-hidden="true" />
        Copiar
      </Button>
    </div>
  );
}

/** One entry: when, how serious, where and what in one line; the whole record when opened. */
function ServerLogEntry({ item, actions }: { item: ServerLogItem; actions: ServerLogActions }) {
  const summary = serverLogSummary(item.line);
  return (
    <li className="border-b border-border last:border-b-0">
      <details className="group">
        <summary className="flex cursor-pointer flex-col gap-1 px-5 py-3 outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 sm:flex-row sm:items-start sm:gap-3">
          <span className="flex items-center gap-2">
            <LoggedAt value={item.loggedAt} />
            <AdminStatus
              tone={LEVEL_TONES[item.level]}
              label={STORED_LOG_LEVEL_LABELS[item.level]}
              dot={false}
            />
            <span className="text-footnote text-muted-foreground">
              {SERVER_LOG_SERVICE_LABELS[item.service]}
            </span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-mono text-sm break-words">{item.event}</span>
            {summary === null ? null : (
              <span className="block text-footnote break-words text-muted-foreground">
                {summary}
              </span>
            )}
          </span>
        </summary>
        <div className="space-y-3 px-5 pb-4">
          <EntryActions item={item} actions={actions} />
          <pre className="max-h-[24rem] overflow-auto overscroll-contain rounded-xl bg-muted p-4 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
            {serverLogDetails(item.line)}
          </pre>
          <p className="text-footnote text-muted-foreground">
            Versão do site: <span className="font-mono">{item.version.slice(0, 12)}</span>
            {item.traceId === null ? null : (
              <>
                {" · "}Código do caminho: <span className="font-mono">{item.traceId}</span>
              </>
            )}
          </p>
        </div>
      </details>
    </li>
  );
}

function ServerLogSkeleton() {
  return (
    <output className="block space-y-3 p-5" aria-label="Carregando registros">
      {["a", "b", "c", "d", "e", "f"].map((key) => (
        <Skeleton key={key} className="h-10" />
      ))}
    </output>
  );
}

interface ServerLogListProps {
  query: ServerLogListQuery;
  filtered: boolean;
  actions: ServerLogActions;
  onClearFilters: () => void;
}

function ServerLogEmpty({
  filtered,
  onClearFilters,
}: Omit<ServerLogListProps, "query" | "actions">) {
  if (filtered) {
    return (
      <EmptyState
        bare
        icon={DocumentTextIcon}
        title="Nenhum registro com esses filtros"
        description="Tire os filtros ou escolha um período maior."
        action={
          <Button variant="outline" onClick={onClearFilters}>
            Tirar os filtros
          </Button>
        }
      />
    );
  }
  return (
    <EmptyState
      bare
      icon={DocumentTextIcon}
      title="Nenhum registro neste período"
      description="Tudo o que o site e o robô registrarem aparece aqui por 7 dias."
    />
  );
}

export function ServerLogList({ query, filtered, actions, onClearFilters }: ServerLogListProps) {
  if (query.isPending) {
    return <ServerLogSkeleton />;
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
    return <ServerLogEmpty filtered={filtered} onClearFilters={onClearFilters} />;
  }
  const footer = problemListFooter(query);
  return (
    <>
      <ul aria-label="Registros do servidor" className="motion-list">
        {items.map((item) => (
          <ServerLogEntry key={item.id} item={item} actions={actions} />
        ))}
      </ul>
      {footer === null ? null : <div className="border-t border-border p-4">{footer}</div>}
    </>
  );
}
