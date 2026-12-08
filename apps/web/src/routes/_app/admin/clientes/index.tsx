import { AltArrowDownIcon, UsersGroupRoundedIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { formatCents } from "@sellbridge/shared/money";
import {
  CUSTOMER_SORTS,
  customersSearchSchema,
  type CustomerSort,
  type CustomersSearch,
} from "@sellbridge/shared/schemas";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AdminPage, AdminPanel } from "@/components/admin-console";
import { AdminDownloadMenu } from "@/components/admin-report/admin-download-menu";
import { CustomerAttentionStats } from "@/components/admin/customer-attention-stats";
import {
  appliedIssueKind,
  CustomerIssuesInbox,
  issueKindGroup,
  QueueTabs,
} from "@/components/admin/customer-issues-inbox";
import {
  CustomerJourneyBoard,
  CustomerJourneySkeleton,
} from "@/components/admin/customer-journey-board";
import { CustomerQuickView } from "@/components/admin/customer-quick-view";
import { CustomerRowActions } from "@/components/admin/customer-row-actions";
import {
  CustomerHealthBadges,
  CustomerScore,
  CustomerStores,
  supplierSummary,
} from "@/components/admin/customer-cells";
import { HealthRing } from "@/components/admin/health-ring";
import { CONTROL_HINTS, TERM_HINTS } from "@/components/icons/action-icons";
import { createServerColumnHelper, DataTable } from "@/components/data/data-table";
import {
  FilterPanel,
  ListToolbar,
  SortMenu,
  type FilterGroupSpec,
} from "@/components/data/list-toolbar";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SearchInput } from "@/components/data/search-input";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { Button } from "@/components/ui/button";
import { GroupNoticeButton } from "@/components/admin/group-notice-dialog";
import { Hint, HintedText } from "@/components/ui/hint";
import { Skeleton } from "@/components/ui/skeleton";
import { AdminRowsSkeleton } from "@/components/admin-console/admin-rows-skeleton";
import type { RankedCustomer } from "@/features/admin/customer-ranking";
import type { adminListCustomers } from "@/features/admin/customers.functions";
import {
  customerIssuesQueryOptions,
  customerJourneyQueryOptions,
  customersQueryOptions,
} from "@/features/admin/customers.queries";
import { rankingNotice } from "@/features/admin/customer-summary";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { countLabel } from "@/lib/count-label";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/admin/clientes/")({
  validateSearch: customersSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps: search }) => {
    if (search.view === "issues") {
      return prefetchOnServer(
        context.queryClient,
        customerIssuesQueryOptions({
          query: search.query,
          issue: search.issue,
          queue: search.queue,
        }),
      );
    }
    if (search.view === "journey") {
      return prefetchOnServer(context.queryClient, customerJourneyQueryOptions(search.query));
    }
    return prefetchOnServer(context.queryClient, customersQueryOptions(search));
  },
  head: () => ({ meta: [{ title: "Clientes (equipe) | SellBridge" }] }),
  component: CustomersPage,
});

type CustomersPageData = Awaited<ReturnType<typeof adminListCustomers>>;

const SORT_LABELS: Record<CustomerSort, string> = {
  health: "Precisa de ajuda",
  setup: "Cadastro mais adiantado",
  revenue: "Receita",
  name: "Nome",
  recent: "Recentes",
};

const SORT_OPTIONS = CUSTOMER_SORTS.map((sort) => ({ value: sort, label: SORT_LABELS[sort] }));

function useUpdateSearch() {
  const navigate = useNavigate({ from: Route.fullPath });
  // A filter changes the list, not the page: keep the scroll where the team is reading.
  return (patch: Partial<CustomersSearch>) =>
    void navigate({
      search: (previous) => ({ ...previous, ...patch }),
      replace: true,
      resetScroll: false,
    });
}

/** The customer's name opens their quick view in place; the row stays where it was. */
function CustomerToggle({ customer }: { customer: RankedCustomer }) {
  const { open } = Route.useSearch();
  const updateSearch = useUpdateSearch();
  const isOpen = open === customer.id;
  return (
    <Hint label={CONTROL_HINTS.customerQuickView} openOnTap={false}>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => updateSearch({ open: isOpen ? undefined : customer.id })}
        className="group/toggle flex max-w-72 min-w-52 items-center gap-1.5 rounded-md text-start outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="min-w-0 space-y-0.5">
          <span
            className="block truncate font-medium underline-offset-4 group-hover/toggle:underline"
            title={customer.name}
          >
            {customer.name}
          </span>
          <span
            className="block truncate text-footnote text-muted-foreground"
            title={customer.email}
          >
            {customer.email}
          </span>
        </span>
        <Icon
          icon={AltArrowDownIcon}
          weight="bold"
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform duration-300 ease-drawer motion-reduce:transition-none",
            isOpen && "rotate-180",
          )}
        />
      </button>
    </Hint>
  );
}

function CustomerActionsCell({ customer }: { customer: RankedCustomer }) {
  const { session } = Route.useRouteContext();
  return (
    <div className="flex justify-end">
      <CustomerRowActions customer={customer} isSelf={customer.id === session.user.id} />
    </div>
  );
}

const columnHelper = createServerColumnHelper<RankedCustomer>();
const columns = columnHelper.columns([
  columnHelper.display({
    id: "health",
    header: () => (
      <HintedText label={TERM_HINTS.customerScore} className="hinted-term">
        Nota
      </HintedText>
    ),
    cell: (info) => <CustomerScore score={info.row.original.health.score} />,
  }),
  columnHelper.accessor("name", {
    header: "Cliente",
    cell: (info) => <CustomerToggle customer={info.row.original} />,
  }),
  columnHelper.display({
    id: "issues",
    header: "Situação",
    cell: (info) => <CustomerHealthBadges customer={info.row.original} />,
  }),
  columnHelper.display({
    id: "stores",
    header: "Lojas e fornecedores",
    cell: (info) => <CustomerStores customer={info.row.original} />,
  }),
  columnHelper.accessor("recentRevenueCents", {
    header: () => <span className="block text-end">Últimos 30 dias</span>,
    cell: (info) => (
      <div className="text-end tabular-nums">
        <p className="font-medium">{formatCents(info.getValue())}</p>
        <p className="text-footnote text-muted-foreground">
          {countLabel(info.row.original.recentOrders, "pedido", "pedidos")}
        </p>
      </div>
    ),
  }),
  columnHelper.display({
    id: "actions",
    header: () => <span className="sr-only">Ações</span>,
    cell: (info) => <CustomerActionsCell customer={info.row.original} />,
  }),
]);

function MobileCustomerRow({ row }: { row: RankedCustomer }) {
  return (
    <Link to="/admin/clientes/$userId" params={{ userId: row.id }} className="flex gap-3">
      <HealthRing score={row.health.score} size="sm" />
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <p className="truncate font-medium">{row.name}</p>
          <p className="truncate text-sm text-muted-foreground">
            {supplierSummary(row).text} · {formatCents(row.recentRevenueCents)} em 30 dias
          </p>
        </div>
        <CustomerHealthBadges customer={row} withHints={false} />
      </div>
    </Link>
  );
}

function useSearchTerm(search: CustomersSearch) {
  const updateSearch = useUpdateSearch();
  return useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (query) => updateSearch({ query, page: 1, open: undefined }),
  });
}

function CustomersPage() {
  const search = Route.useSearch();
  const { session } = Route.useRouteContext();
  const { term, setTerm } = useSearchTerm(search);
  return (
    <AdminPage title="Clientes" description="Quem precisa de ajuda aparece primeiro.">
      {search.view === "list" ? <ListStats search={search} /> : null}
      <ListToolbar
        action={
          <div className="flex flex-wrap gap-2">
            {search.view === "list" ? <GroupNoticeAction search={search} /> : null}
            <AdminDownloadMenu role={session.user.role} kinds={["clientes"]} />
          </div>
        }
        search={
          <SearchInput
            label="Buscar clientes"
            placeholder="Buscar por nome ou e-mail"
            className="w-full"
            value={term}
            onValueChange={setTerm}
          />
        }
      >
        {search.view === "list" ? <ListControls search={search} /> : null}
        {search.view === "issues" ? <IssuesControls search={search} /> : null}
      </ListToolbar>
      {search.view === "list" ? <ListView search={search} /> : null}
      {search.view === "issues" ? <IssuesView search={search} /> : null}
      {search.view === "journey" ? <JourneyView query={search.query} /> : null}
    </AdminPage>
  );
}

/** Opens the group message on the supplier the list is filtered by, if any. */
function GroupNoticeAction({ search }: { search: CustomersSearch }) {
  const query = useQuery(customersQueryOptions(search));
  return (
    <GroupNoticeButton
      initialSupplier={search.supplier}
      suppliers={query.data?.supplierOptions ?? []}
    />
  );
}

/** Who needs help and the problems that stop sales, above the controls that slice the list. */
function ListStats({ search }: { search: CustomersSearch }) {
  const query = useQuery(customersQueryOptions(search));
  if (query.data === undefined) {
    return <Skeleton className="h-[5.5rem] rounded-2xl" aria-label="Carregando pendências" />;
  }
  return <CustomerAttentionStats counts={query.data} search={search} />;
}

const ALL_SUPPLIERS = "all";

/** Only the customers selling one supplier, through a shop or the one picked in onboarding. */
function supplierGroup(
  value: string | undefined,
  options: readonly { id: string; name: string }[],
): FilterGroupSpec {
  return {
    key: "supplier",
    label: "Fornecedor",
    options: [
      { value: ALL_SUPPLIERS, label: "Todos os fornecedores" },
      ...options.map((option) => ({ value: option.id, label: option.name })),
    ],
    value: value ?? ALL_SUPPLIERS,
    defaultValue: ALL_SUPPLIERS,
  };
}

/** The list's "Filtros" (kind of problem, supplier) and "Ordenar", beside the search. */
function ListControls({ search }: { search: CustomersSearch }) {
  const query = useQuery(customersQueryOptions(search));
  const updateSearch = useUpdateSearch();
  const options = query.data?.supplierOptions ?? [];
  return (
    <>
      <FilterPanel
        groups={[
          issueKindGroup(search.issue, query.data?.issueCounts),
          supplierGroup(search.supplier, options),
        ]}
        onApply={({ groups }) => {
          const supplier = options.find((option) => option.id === groups.supplier)?.id;
          const issue = appliedIssueKind(groups.issue);
          updateSearch({ issue, supplier, page: 1, open: undefined });
        }}
      />
      <SortMenu
        value={search.sort}
        options={SORT_OPTIONS}
        onChange={(value) => {
          const sort = CUSTOMER_SORTS.find((option) => option === value) ?? "health";
          updateSearch({ sort, page: 1 });
        }}
      />
    </>
  );
}

/** The inbox's "Filtros": the kind of issue; the queue is in the tabs over the list. */
function IssuesControls({ search }: { search: CustomersSearch }) {
  const query = useQuery(
    customerIssuesQueryOptions({ query: search.query, issue: search.issue, queue: search.queue }),
  );
  const updateSearch = useUpdateSearch();
  return (
    <FilterPanel
      groups={[issueKindGroup(search.issue, query.data?.issueCounts, "Que travam a venda")]}
      onApply={({ groups }) => updateSearch({ issue: appliedIssueKind(groups.issue) })}
    />
  );
}

function withNotice(notice: string | undefined): { description?: string } {
  return notice === undefined ? {} : { description: notice };
}

function ListView({ search }: { search: CustomersSearch }) {
  const query = useQuery(customersQueryOptions(search));
  const updateSearch = useUpdateSearch();
  return (
    <AdminPanel
      label="Lista de clientes"
      {...withNotice(query.data === undefined ? undefined : rankingNotice(query.data))}
      flush
    >
      <CustomersTable
        query={query}
        openId={search.open}
        filtered={search.issue !== undefined || search.supplier !== undefined}
        onClearFilters={() =>
          updateSearch({ issue: undefined, supplier: undefined, page: 1, open: undefined })
        }
        onPageChange={(page) => updateSearch({ page, open: undefined })}
      />
    </AdminPanel>
  );
}

function NoCustomers({
  filtered,
  onClearFilters,
}: {
  filtered: boolean;
  onClearFilters: () => void;
}) {
  if (!filtered) {
    return (
      <EmptyState
        bare
        icon={UsersGroupRoundedIcon}
        title="Nenhum cliente com essa busca"
        description="Confira o nome ou o e-mail buscado."
      />
    );
  }
  return (
    <EmptyState
      bare
      icon={UsersGroupRoundedIcon}
      title="Ninguém com esses filtros"
      description="Limpe os filtros para ver todos os clientes."
      action={
        <Button variant="outline" onClick={onClearFilters}>
          Limpar filtros
        </Button>
      }
    />
  );
}

/** Same columns as the loaded table, so the panel does not jump when the data arrives. */
function CustomersSkeleton() {
  return (
    <output className="block space-y-4 p-5" aria-label="Carregando clientes">
      {["a", "b", "c", "d", "e", "f"].map((key) => (
        <div key={key} className="grid grid-cols-[2.25rem_1fr_8rem_10rem_6rem] items-center gap-4">
          <Skeleton className="size-9 rounded-full" />
          <Skeleton className="h-9" />
          <Skeleton className="h-6" />
          <Skeleton className="h-4" />
          <Skeleton className="h-9" />
        </div>
      ))}
    </output>
  );
}

function PanelError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="p-4">
      <ErrorState message={errorMessage(error)} onRetry={onRetry} />
    </div>
  );
}

interface CustomersTableProps {
  query: UseQueryResult<CustomersPageData>;
  openId: string | undefined;
  filtered: boolean;
  onClearFilters: () => void;
  onPageChange: (page: number) => void;
}

function CustomersTable({
  query,
  openId,
  filtered,
  onClearFilters,
  onPageChange,
}: CustomersTableProps) {
  const { session } = Route.useRouteContext();
  if (query.isPending) {
    return <CustomersSkeleton />;
  }
  if (query.isError) {
    return <PanelError error={query.error} onRetry={() => void query.refetch()} />;
  }
  if (query.data.items.length === 0) {
    return <NoCustomers filtered={filtered} onClearFilters={onClearFilters} />;
  }
  return (
    <DataTable
      columns={columns}
      data={query.data.items}
      getRowId={(row) => row.id}
      caption="Clientes da plataforma"
      bare
      renderMobileRow={(row) => <MobileCustomerRow row={row} />}
      renderRowDetail={(row) =>
        row.id === openId ? (
          <CustomerQuickView customer={row} isSelf={row.id === session.user.id} />
        ) : null
      }
      footer={
        <PaginationBar
          page={query.data.page}
          totalPages={query.data.totalPages}
          total={query.data.total}
          onPageChange={onPageChange}
        />
      }
    />
  );
}

/** Under the inbox title: the order of the rows, or that the list was cut. */
function issuesDescription(shown: number, total: number): string {
  if (total > shown) {
    return `As ${shown} mais urgentes de ${total}. Filtre por tipo para ver as demais.`;
  }
  return "O tipo mais urgente primeiro e, em cada tipo, a conta mais fraca.";
}

function IssuesBody({ search }: { search: CustomersSearch }) {
  const { session } = Route.useRouteContext();
  const query = useQuery(
    customerIssuesQueryOptions({ query: search.query, issue: search.issue, queue: search.queue }),
  );
  if (query.isPending) {
    return <AdminRowsSkeleton label="Carregando pendências" />;
  }
  if (query.isError) {
    return <PanelError error={query.error} onRetry={() => void query.refetch()} />;
  }
  return (
    <CustomerIssuesInbox
      entries={query.data.entries}
      queue={search.queue}
      adminId={session.user.id}
    />
  );
}

function IssuesView({ search }: { search: CustomersSearch }) {
  const updateSearch = useUpdateSearch();
  const query = useQuery(
    customerIssuesQueryOptions({ query: search.query, issue: search.issue, queue: search.queue }),
  );
  return (
    <AdminPanel
      label="Pendências"
      title={
        <QueueTabs
          queue={search.queue}
          counts={query.data?.queueCounts}
          onChange={(queue) => updateSearch({ queue })}
        />
      }
      {...(query.data === undefined
        ? {}
        : {
            description: issuesDescription(query.data.entries.length, query.data.total),
          })}
      flush
    >
      <IssuesBody search={search} />
    </AdminPanel>
  );
}

function JourneyView({ query: searchQuery }: { query: string | undefined }) {
  const query = useQuery(customerJourneyQueryOptions(searchQuery));
  if (query.isPending) {
    return <CustomerJourneySkeleton />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  return <CustomerJourneyBoard columns={query.data} />;
}
