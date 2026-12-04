import {
  AUDIT_PERIODS,
  auditSearchSchema,
  type AuditPeriod,
  type AuditSearchParams,
  type AuditSourceFilter,
} from "@sellbridge/shared/schemas";
import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { AdminDownloadMenu } from "@/components/admin-report/admin-download-menu";
import { AuditList } from "@/components/admin-audit/audit-list";
import {
  FilterPanel,
  ListToolbar,
  type FilterGroupSpec,
  type FilterSelection,
} from "@/components/data/list-toolbar";
import { SearchInput } from "@/components/data/search-input";
import { AdminPage, AdminPanel, AdminTabs, type AdminTab } from "@/components/admin-console";
import { AUDIT_PERIOD_LABELS, auditEmptyTitle } from "@/features/admin-audit/audit-copy";
import { auditQueryOptions, type AuditListData } from "@/features/admin-audit/audit.queries";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { prefetchOnServer } from "@/lib/prefetch";

/** Item 28.b: the platform's trail is for admins; the rest of the team lands on the inbox. */
export const Route = createFileRoute("/_app/admin/auditoria")({
  beforeLoad: ({ context }) => {
    if (!hasStaffPermission(context.session.user.role, "audit.view")) {
      throw redirect({ to: "/admin/chamados" });
    }
  },
  validateSearch: auditSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps: search }) =>
    prefetchOnServer(context.queryClient, auditQueryOptions(search)),
  head: () => ({ meta: [{ title: "Auditoria (equipe) | SellBridge" }] }),
  component: AuditPage,
});

/** The trail's areas as tabs: one tap instead of a filter panel, and the area stays in the URL. */
const SOURCE_TABS: readonly { key: AuditSourceFilter | "all"; label: string }[] = [
  { key: "all", label: "Tudo" },
  { key: "account", label: "Contas" },
  { key: "catalog", label: "Catálogo" },
  { key: "support", label: "Suporte" },
];

function tabCount(key: AuditSourceFilter | "all", data: AuditListData | undefined) {
  if (data === undefined) {
    return {};
  }
  if (key === "all") {
    return { count: data.counts.account + data.counts.catalog + data.counts.support };
  }
  return { count: data.counts[key] };
}

function sourceTabs(search: AuditSearchParams, data: AuditListData | undefined): AdminTab[] {
  return SOURCE_TABS.map((tab) => ({
    key: tab.key,
    label: tab.label,
    ...tabCount(tab.key, data),
    link: {
      to: "/admin/auditoria",
      search: { ...search, source: tab.key === "all" ? undefined : tab.key, page: 1 },
    },
  }));
}

const ALL = "todos";

function filterGroups(
  search: AuditSearchParams,
  data: AuditListData | undefined,
): FilterGroupSpec[] {
  const actors = data?.actors ?? [];
  return [
    {
      key: "actor",
      label: "Pessoa da equipe",
      options: [
        { value: ALL, label: "Todas" },
        ...actors.map((actor) => ({ value: actor.id, label: actor.name })),
      ],
      value: search.actor ?? ALL,
      defaultValue: ALL,
    },
    {
      key: "period",
      label: "Período",
      options: [
        { value: ALL, label: "Tudo" },
        ...AUDIT_PERIODS.map((period) => ({ value: period, label: AUDIT_PERIOD_LABELS[period] })),
      ],
      value: search.period ?? ALL,
      defaultValue: ALL,
    },
  ];
}

function periodOf(value: string | undefined): AuditPeriod | undefined {
  return AUDIT_PERIODS.find((period) => period === value);
}

function filtersFromSelection(selection: FilterSelection): Partial<AuditSearchParams> {
  const actor = selection.groups["actor"];
  return {
    actor: actor === undefined || actor === ALL ? undefined : actor,
    period: periodOf(selection.groups["period"]),
    page: 1,
  };
}

function useUpdateSearch() {
  const navigate = useNavigate({ from: Route.fullPath });
  // A filter changes the list, not the page: keep the scroll where the admin is reading.
  return (patch: Partial<AuditSearchParams>) =>
    void navigate({
      search: (previous) => ({ ...previous, ...patch }),
      replace: true,
      resetScroll: false,
    });
}

function emptyTitle(search: AuditSearchParams, data: AuditListData | undefined) {
  const actorName = data?.actors.find((actor) => actor.id === search.actor)?.name ?? null;
  return auditEmptyTitle({
    actorName,
    period: search.period,
    query: search.query,
    areaChosen: search.source !== undefined,
  });
}

const NO_FILTERS: Partial<AuditSearchParams> = {
  source: undefined,
  query: undefined,
  actor: undefined,
  period: undefined,
  page: 1,
};

function AuditPanel({
  search,
  query,
  updateSearch,
}: {
  search: AuditSearchParams;
  query: UseQueryResult<AuditListData>;
  updateSearch: (patch: Partial<AuditSearchParams>) => void;
}) {
  return (
    <AdminPanel title="Ações da equipe" description="Da mais recente à mais antiga." flush>
      <AuditList
        query={query}
        showArea={search.source === undefined}
        actorFilter={{
          active: search.actor,
          onPick: (actor) => updateSearch({ actor, page: 1 }),
        }}
        filteredTitle={emptyTitle(search, query.data)}
        onClearFilters={() => updateSearch(NO_FILTERS)}
        onPageChange={(page) => updateSearch({ page })}
      />
    </AdminPanel>
  );
}

function AuditPage() {
  const search = Route.useSearch();
  const { session } = Route.useRouteContext();
  const updateSearch = useUpdateSearch();
  const query = useQuery(auditQueryOptions(search));
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (value) => updateSearch({ query: value, page: 1 }),
  });
  return (
    <AdminPage
      title="Auditoria"
      description="O que a equipe fez nas contas, no catálogo e nos chamados."
      tabs={
        <AdminTabs
          label="Área da auditoria"
          tabs={sourceTabs(search, query.data)}
          current={search.source ?? "all"}
        />
      }
    >
      <ListToolbar
        action={<AdminDownloadMenu role={session.user.role} kinds={["auditoria"]} />}
        search={
          <SearchInput
            label="Buscar na auditoria"
            placeholder="Buscar cliente, fornecedor, produto ou chamado"
            className="w-full"
            value={term}
            onValueChange={setTerm}
          />
        }
      >
        <FilterPanel
          groups={filterGroups(search, query.data)}
          onApply={(selection) => updateSearch(filtersFromSelection(selection))}
        />
      </ListToolbar>
      <AuditPanel search={search} query={query} updateSearch={updateSearch} />
    </AdminPage>
  );
}
