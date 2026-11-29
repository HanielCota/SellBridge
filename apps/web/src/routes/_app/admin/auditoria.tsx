import {
  auditSearchSchema,
  type AuditSearchParams,
  type AuditSourceFilter,
} from "@sellbridge/shared/schemas";
import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { AdminDownloadMenu } from "@/components/admin-report/admin-download-menu";
import { AuditTable } from "@/components/admin-audit/audit-table";
import { ListToolbar } from "@/components/data/list-toolbar";
import { SearchInput } from "@/components/data/search-input";
import { AdminPage, AdminPanel, AdminTabs, type AdminTab } from "@/components/admin-console";
import { auditQueryOptions } from "@/features/admin-audit/audit.queries";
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

function sourceTabs(search: AuditSearchParams): AdminTab[] {
  return SOURCE_TABS.map((tab) => ({
    key: tab.key,
    label: tab.label,
    link: {
      to: "/admin/auditoria",
      search: { ...search, source: tab.key === "all" ? undefined : tab.key, page: 1 },
    },
  }));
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

function AuditPage() {
  const search = Route.useSearch();
  const { session } = Route.useRouteContext();
  const updateSearch = useUpdateSearch();
  const query = useQuery(auditQueryOptions(search));
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (value) => updateSearch({ query: value, page: 1 }),
  });
  const filtered = search.source !== undefined || (search.query ?? "") !== "";
  return (
    <AdminPage
      title="Auditoria"
      description="O que a equipe fez nas contas, no catálogo e nos chamados."
      tabs={
        <AdminTabs
          label="Área da auditoria"
          tabs={sourceTabs(search)}
          current={search.source ?? "all"}
        />
      }
    >
      <ListToolbar
        action={<AdminDownloadMenu role={session.user.role} kinds={["auditoria"]} />}
        search={
          <SearchInput
            label="Buscar na auditoria"
            placeholder="Buscar pessoa, cliente ou item"
            className="w-full"
            value={term}
            onValueChange={setTerm}
          />
        }
      />
      <AdminPanel
        title="Ações da equipe"
        description="Da mais recente à mais antiga."
        {...(query.data === undefined ? {} : { count: query.data.total })}
        flush
      >
        <AuditTable
          query={query}
          filtered={filtered}
          onClearFilters={() => updateSearch({ source: undefined, query: undefined, page: 1 })}
          onPageChange={(page) => updateSearch({ page })}
        />
      </AdminPanel>
    </AdminPage>
  );
}
