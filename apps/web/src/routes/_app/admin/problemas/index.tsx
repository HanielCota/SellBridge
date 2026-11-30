import { PROBLEM_AREA_LABELS, PROBLEM_AREAS } from "@sellbridge/shared/problem-areas";
import {
  type ProblemPeriod,
  type ProblemSearchParams,
  type ProblemStatusFilter,
  problemSearchSchema,
} from "@sellbridge/shared/schemas";
import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AdminPage, AdminPanel, AdminTabs, type AdminTab } from "@/components/admin-console";
import { ProblemList } from "@/components/admin-problems/problem-list";
import { FilterPanel, ListToolbar, type FilterGroupSpec } from "@/components/data/list-toolbar";
import { PeriodMenu, type PeriodOption } from "@/components/reports/period-filters";
import { problemListQueryOptions } from "@/features/admin-problems/problems.queries";
import { Icon } from "@/components/icons/icon";
import { InfoCircleIcon } from "@/components/icons/solar";
import { HintedText } from "@/components/ui/hint";

const RETENTION_HINT =
  "Cada problema some 30 dias depois da última vez. Devolução e pagamento guardado ficam até serem resolvidos.";

function ProblemsTitle() {
  return (
    <span className="inline-flex items-center gap-2">
      Problemas
      <HintedText label={RETENTION_HINT} className="inline-flex text-muted-foreground">
        <Icon
          icon={InfoCircleIcon}
          aria-label="Por quanto tempo os problemas ficam aqui"
          className="size-5"
        />
      </HintedText>
    </span>
  );
}

export const Route = createFileRoute("/_app/admin/problemas/")({
  validateSearch: problemSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: async ({ context, deps: search }) => {
    if (import.meta.env.SSR) {
      await context.queryClient.prefetchInfiniteQuery(problemListQueryOptions(search));
    }
  },
  head: () => ({ meta: [{ title: "Problemas (equipe) | SellBridge" }] }),
  component: ProblemsPage,
});

/** The queue's two states as tabs: the team works "Em aberto"; "Resolvidos" is the record. */
const STATUS_TABS: readonly { key: ProblemStatusFilter; label: string }[] = [
  { key: "open", label: "Em aberto" },
  { key: "resolved", label: "Resolvidos" },
];

const PERIOD_OPTIONS: readonly PeriodOption<ProblemPeriod>[] = [
  { value: "24h", label: "24 horas" },
  { value: "7d", label: "7 dias" },
  { value: "30d", label: "30 dias" },
];

const PERIOD_PHRASES: Record<ProblemPeriod, string> = {
  "24h": "nas últimas 24 horas",
  "7d": "nos últimos 7 dias",
  "30d": "nos últimos 30 dias",
};

const ALL_AREAS = "all";

function useUpdateSearch() {
  const navigate = useNavigate({ from: Route.fullPath });
  return (patch: Partial<ProblemSearchParams>) =>
    void navigate({
      search: (previous) => ({ ...previous, ...patch }),
      replace: true,
      resetScroll: false,
    });
}

function statusTabs(search: ProblemSearchParams): AdminTab[] {
  return STATUS_TABS.map((tab) => ({
    key: tab.key,
    label: tab.label,
    link: { to: "/admin/problemas", search: { ...search, status: tab.key } },
  }));
}

/** "Filtros": the area the problem comes from; the state lives in the tabs. */
function areaFilterGroup(search: ProblemSearchParams): FilterGroupSpec {
  return {
    key: "area",
    label: "Área",
    options: [
      { value: ALL_AREAS, label: "Todas as áreas" },
      ...PROBLEM_AREAS.map((area) => ({ value: area, label: PROBLEM_AREA_LABELS[area] })),
    ],
    value: search.area ?? ALL_AREAS,
    defaultValue: ALL_AREAS,
  };
}

function ProblemsPage() {
  const search = Route.useSearch();
  const updateSearch = useUpdateSearch();
  const query = useInfiniteQuery(problemListQueryOptions(search));
  const showingResolved = search.status === "resolved";
  return (
    <AdminPage
      title={<ProblemsTitle />}
      description="O que falhou no site e nas tarefas automáticas. Primeiro o que mexe com dinheiro."
      tabs={
        <AdminTabs
          label="Situação dos problemas"
          tabs={statusTabs(search)}
          current={search.status}
        />
      }
    >
      <ListToolbar>
        <PeriodMenu
          options={PERIOD_OPTIONS}
          value={search.period}
          onChange={(period) => updateSearch({ period })}
        />
        <FilterPanel
          groups={[areaFilterGroup(search)]}
          onApply={({ groups }) =>
            updateSearch({ area: PROBLEM_AREAS.find((area) => area === groups.area) })
          }
        />
      </ListToolbar>
      <AdminPanel label={showingResolved ? "Problemas resolvidos" : "Problemas em aberto"} flush>
        <ProblemList
          query={query}
          showingResolved={showingResolved}
          filtered={search.area !== undefined}
          periodPhrase={PERIOD_PHRASES[search.period]}
          onClearFilters={() => updateSearch({ area: undefined })}
        />
      </AdminPanel>
    </AdminPage>
  );
}
