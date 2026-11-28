import {
  staffTicketsSearchSchema,
  TICKET_CATEGORIES,
  TICKET_CATEGORY_LABELS,
  TICKET_PRIORITIES,
  TICKET_PRIORITY_LABELS,
  TICKET_QUEUE_LABELS,
  TICKET_STATUS_LABELS,
  TICKET_STATUSES,
  type StaffTicketsSearch,
  type TicketQueue,
} from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AdminPage, AdminPanel, AdminTabs, type AdminTab } from "@/components/admin-console";
import { TicketTable } from "@/components/admin-tickets/ticket-table";
import {
  FilterPanel,
  ListToolbar,
  type FilterGroupSpec,
  type FilterSelection,
} from "@/components/data/list-toolbar";
import { SearchInput } from "@/components/data/search-input";
import { StaffShortcutFilters } from "@/components/support/staff-shortcut-filters";
import {
  staffQueueCountsQueryOptions,
  staffTicketsQueryOptions,
} from "@/features/support/support.queries";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { prefetchOnServer } from "@/lib/prefetch";

export const Route = createFileRoute("/_app/admin/chamados/")({
  validateSearch: staffTicketsSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps: search }) =>
    prefetchOnServer(context.queryClient, staffTicketsQueryOptions(search)),
  head: () => ({ meta: [{ title: "Chamados (equipe) | SellBridge" }] }),
  component: StaffTicketsPage,
});

/** The queues as tabs, the default first, then what needs someone, then what the team only reads. */
const QUEUE_TABS: readonly TicketQueue[] = ["all", "overdue", "unassigned", "mine", "suppliers"];

type QueueCounts = Partial<Record<TicketQueue, number>>;

function queueTabs(search: StaffTicketsSearch, counts: QueueCounts | undefined): AdminTab[] {
  return QUEUE_TABS.map((queue) => ({
    key: queue,
    label: TICKET_QUEUE_LABELS[queue],
    link: { to: "/admin/chamados", search: { ...search, queue, page: 1 } },
    ...(counts?.[queue] === undefined ? {} : { count: counts[queue] }),
  }));
}

const ALL = "all";

interface ChoiceGroupInput<TValue extends string> {
  key: string;
  label: string;
  allLabel: string;
  value: TValue | undefined;
  options: readonly TValue[];
  labels: Record<TValue, string>;
}

/** One optional filter of the panel: "all" first, then one option per value. */
function choiceGroup<TValue extends string>(input: ChoiceGroupInput<TValue>): FilterGroupSpec {
  return {
    key: input.key,
    label: input.label,
    options: [
      { value: ALL, label: input.allLabel },
      ...input.options.map((option) => ({ value: option, label: input.labels[option] })),
    ],
    value: input.value ?? ALL,
    defaultValue: ALL,
  };
}

function ticketFilterGroups(search: StaffTicketsSearch): FilterGroupSpec[] {
  return [
    choiceGroup({
      key: "status",
      label: "Situação",
      allLabel: "Todas",
      value: search.status,
      options: TICKET_STATUSES,
      labels: TICKET_STATUS_LABELS,
    }),
    choiceGroup({
      key: "priority",
      label: "Prioridade",
      allLabel: "Todas",
      value: search.priority,
      options: TICKET_PRIORITIES,
      labels: TICKET_PRIORITY_LABELS,
    }),
    choiceGroup({
      key: "category",
      label: "Tema",
      allLabel: "Todos os temas",
      value: search.category,
      options: TICKET_CATEGORIES,
      labels: TICKET_CATEGORY_LABELS,
    }),
  ];
}

function filterPatch(groups: FilterSelection["groups"]): Partial<StaffTicketsSearch> {
  return {
    status: TICKET_STATUSES.find((option) => option === groups.status),
    priority: TICKET_PRIORITIES.find((option) => option === groups.priority),
    category: TICKET_CATEGORIES.find((option) => option === groups.category),
  };
}

const CLEARED_FILTERS: Partial<StaffTicketsSearch> = {
  query: undefined,
  status: undefined,
  priority: undefined,
  category: undefined,
  situacao: undefined,
  responsavel: undefined,
  origem: undefined,
};

function isFiltered(search: StaffTicketsSearch): boolean {
  return [
    search.query,
    search.status,
    search.priority,
    search.category,
    search.situacao,
    search.responsavel,
    search.origem,
  ].some((value) => value !== undefined);
}

/**
 * The control row stays pinned under the app header while the queue scrolls, so the search is
 * never left cut in half beneath it.
 */
function PinnedToolbar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky top-[var(--app-header-height,0px)] z-20 bg-background py-2">
      {children}
    </div>
  );
}

/** Search on the left; the shortcuts the performance screen opened with, then "Filtros". */
function TicketToolbar({
  search,
  onChange,
}: {
  search: StaffTicketsSearch;
  onChange: (patch: Partial<StaffTicketsSearch>) => void;
}) {
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (nextQuery) => onChange({ query: nextQuery }),
  });
  return (
    <PinnedToolbar>
      <ListToolbar
        search={
          <SearchInput
            label="Buscar chamados"
            placeholder="Assunto, revendedor ou e-mail"
            className="w-full"
            value={term}
            onValueChange={setTerm}
          />
        }
      >
        <StaffShortcutFilters search={search} onChange={onChange} />
        <FilterPanel
          groups={ticketFilterGroups(search)}
          onApply={({ groups }) => onChange(filterPatch(groups))}
        />
      </ListToolbar>
    </PinnedToolbar>
  );
}

function StaffTicketsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const query = useQuery(staffTicketsQueryOptions(search));
  const counts = useQuery(staffQueueCountsQueryOptions());

  function updateSearch(patch: Partial<StaffTicketsSearch>) {
    void navigate({
      search: (previous) => ({ ...previous, page: 1, ...patch }),
      replace: true,
      resetScroll: false,
    });
  }

  return (
    <AdminPage
      title="Chamados"
      description="Pegue os chamados sem responsável e responda dentro do prazo de cada prioridade."
      tabs={
        <AdminTabs
          label="Filas de chamados"
          tabs={queueTabs(search, counts.data)}
          current={search.queue}
        />
      }
    >
      <TicketToolbar search={search} onChange={updateSearch} />
      <AdminPanel label={`Chamados: ${TICKET_QUEUE_LABELS[search.queue]}`} flush>
        <TicketTable
          query={query}
          queue={search.queue}
          filtered={isFiltered(search)}
          onClearFilters={() => updateSearch(CLEARED_FILTERS)}
          onPageChange={(page) => updateSearch({ page })}
        />
      </AdminPanel>
    </AdminPage>
  );
}
