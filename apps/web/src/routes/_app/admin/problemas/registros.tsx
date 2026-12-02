import {
  type ServerLogPeriod,
  type ServerLogSearchParams,
  serverLogSearchSchema,
} from "@sellbridge/shared/schemas";
import { REPORT_TIME_ZONE } from "@sellbridge/shared/period-range";
import { STORED_LOG_LEVEL_LABELS, STORED_LOG_LEVELS } from "@sellbridge/shared/server-logs";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AdminPage, AdminPanel, AdminTabs } from "@/components/admin-console";
import { problemPageTabs } from "@/components/admin-problems/problem-tabs";
import {
  SERVER_LOG_SERVICE_LABELS,
  ServerLogList,
} from "@/components/admin-problems/server-log-list";
import { FilterPanel, ListToolbar, type FilterGroupSpec } from "@/components/data/list-toolbar";
import { SearchInput } from "@/components/data/search-input";
import { PeriodMenu, type PeriodOption } from "@/components/reports/period-filters";
import { Button } from "@/components/ui/button";
import { megabytesLabel } from "@/features/admin-problems/server-log-line";
import {
  serverLogListQueryOptions,
  serverLogUsageQueryOptions,
} from "@/features/admin-problems/server-logs.queries";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";

export const Route = createFileRoute("/_app/admin/problemas/registros")({
  validateSearch: serverLogSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: async ({ context, deps: search }) => {
    if (import.meta.env.SSR) {
      await context.queryClient.prefetchInfiniteQuery(serverLogListQueryOptions(search));
    }
  },
  head: () => ({ meta: [{ title: "Registros do servidor (equipe) | SellBridge" }] }),
  component: ServerLogsPage,
});

const PERIOD_OPTIONS: readonly PeriodOption<ServerLogPeriod>[] = [
  { value: "1h", label: "1 hora" },
  { value: "24h", label: "24 horas" },
  { value: "7d", label: "7 dias" },
];

const ALL = "all";

type SearchPatch = Partial<ServerLogSearchParams>;

function useUpdateSearch() {
  const navigate = useNavigate({ from: Route.fullPath });
  return (patch: SearchPatch) =>
    void navigate({
      search: (previous) => ({ ...previous, ...patch }),
      replace: true,
      resetScroll: false,
    });
}

function filterGroups(search: ServerLogSearchParams): FilterGroupSpec[] {
  return [
    {
      key: "level",
      label: "Tipo",
      options: [
        { value: ALL, label: "Todos" },
        ...STORED_LOG_LEVELS.toReversed().map((level) => ({
          value: level,
          label: STORED_LOG_LEVEL_LABELS[level],
        })),
      ],
      value: search.level ?? ALL,
      defaultValue: ALL,
    },
    {
      key: "service",
      label: "Onde",
      options: [
        { value: ALL, label: "Site e robô" },
        { value: "web", label: SERVER_LOG_SERVICE_LABELS.web },
        { value: "worker", label: SERVER_LOG_SERVICE_LABELS.worker },
      ],
      value: search.service ?? ALL,
      defaultValue: ALL,
    },
  ];
}

function filtersFromSelection(groups: Readonly<Record<string, string>>): SearchPatch {
  return {
    level: STORED_LOG_LEVELS.find((level) => level === groups.level),
    service: groups.service === "web" || groups.service === "worker" ? groups.service : undefined,
  };
}

const CLEARED_FILTERS: SearchPatch = {
  from: undefined,
  until: undefined,
  level: undefined,
  service: undefined,
  event: undefined,
  text: undefined,
  trace: undefined,
};

function isFiltered(search: ServerLogSearchParams): boolean {
  const { from, level, service, event, text, trace } = search;
  return [from, level, service, event, text, trace].some((value) => value !== undefined);
}

const momentTime = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: REPORT_TIME_ZONE,
});

/** The filters a link or a click set, each with its own way out, above the list. */
function ActiveFilters({
  search,
  onChange,
}: {
  search: ServerLogSearchParams;
  onChange: (patch: SearchPatch) => void;
}) {
  const chips: { key: string; label: string; clear: SearchPatch }[] = [];
  if (search.from !== undefined) {
    const until = search.until === undefined ? "agora" : momentTime.format(new Date(search.until));
    chips.push({
      key: "window",
      label: `De ${momentTime.format(new Date(search.from))} até ${until}`,
      clear: { from: undefined, until: undefined },
    });
  }
  if (search.trace !== undefined) {
    chips.push({ key: "trace", label: `Rastreio ${search.trace}`, clear: { trace: undefined } });
  }
  if (search.event !== undefined) {
    chips.push({ key: "event", label: `Evento ${search.event}`, clear: { event: undefined } });
  }
  if (chips.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map((chip) => (
        <Button
          key={chip.key}
          variant="secondary"
          size="sm"
          aria-label={`Tirar o filtro: ${chip.label}`}
          onClick={() => onChange(chip.clear)}
        >
          {chip.label}
          <span aria-hidden="true">×</span>
        </Button>
      ))}
    </div>
  );
}

/** "Ocupando 12 MB de 300 MB · cada registro fica 7 dias": how full the history is. */
function UsageLine() {
  const usage = useQuery(serverLogUsageQueryOptions());
  if (!usage.isSuccess) {
    return null;
  }
  const { diskBytes, maximumBytes, retentionDays } = usage.data;
  return (
    <p className="text-footnote text-muted-foreground">
      Ocupando {megabytesLabel(diskBytes)} de {megabytesLabel(maximumBytes)} · cada registro fica{" "}
      {retentionDays} dias; passando do limite, os mais antigos saem antes.
    </p>
  );
}

function ServerLogsPage() {
  const search = Route.useSearch();
  const updateSearch = useUpdateSearch();
  const query = useInfiniteQuery(serverLogListQueryOptions(search));
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.text,
    commitQuery: (value) => updateSearch({ text: value }),
  });
  return (
    <AdminPage
      title="Problemas"
      description="Tudo o que o site e o robô registraram, para ver o que aconteceu antes e depois de um problema."
      tabs={<AdminTabs label="Problemas e registros" tabs={problemPageTabs()} current="logs" />}
    >
      <ListToolbar
        search={
          <SearchInput
            label="Buscar nos registros"
            placeholder="Buscar texto, número de pedido ou loja"
            className="w-full"
            value={term}
            onValueChange={setTerm}
          />
        }
      >
        <PeriodMenu
          options={PERIOD_OPTIONS}
          value={search.period}
          onChange={(period) => updateSearch({ period, from: undefined, until: undefined })}
        />
        <FilterPanel
          groups={filterGroups(search)}
          onApply={({ groups }) => updateSearch(filtersFromSelection(groups))}
        />
      </ListToolbar>
      <ActiveFilters search={search} onChange={updateSearch} />
      <UsageLine />
      <AdminPanel label="Registros do servidor" flush>
        <ServerLogList
          query={query}
          filtered={isFiltered(search)}
          actions={{
            onShowEvent: (event) => updateSearch({ event }),
            onShowTrace: (trace) =>
              updateSearch({ trace, period: "7d", from: undefined, until: undefined }),
          }}
          onClearFilters={() => {
            setTerm("");
            updateSearch(CLEARED_FILTERS);
          }}
        />
      </AdminPanel>
    </AdminPage>
  );
}
