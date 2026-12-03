import { AddIcon, HeadphonesRoundSoundIcon } from "@/components/icons/solar";
import {
  TICKET_STATUSES,
  ticketsSearchSchema,
  type TicketsSearch,
} from "@sellbridge/shared/schemas";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { FilterPanel, ListToolbar } from "@/components/data/list-toolbar";
import { SearchInput } from "@/components/data/search-input";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { Icon } from "@/components/icons/icon";
import { SupportLayout } from "@/components/support/support-layout";
import { SupportListSkeleton, TicketList, type TicketPage } from "@/components/support/ticket-list";
import { Button } from "@/components/ui/button";
import { CUSTOMER_TICKET_STATUS_LABELS } from "@/features/support/customer-ticket-state";
import { myTicketsQueryOptions } from "@/features/support/support.queries";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";

export const Route = createFileRoute("/_app/suporte/")({
  validateSearch: ticketsSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps: search }) =>
    prefetchOnServer(context.queryClient, myTicketsQueryOptions(search)),
  head: () => ({ meta: [{ title: "Suporte | SellBridge" }] }),
  component: SupportPage,
});

function NewTicketLink() {
  return (
    <Button asChild>
      <Link to="/suporte/novo">
        <Icon icon={AddIcon} aria-hidden="true" />
        Novo chamado
      </Link>
    </Button>
  );
}

const ALL_STATUSES = "all";

const STATUS_OPTIONS = [
  { value: ALL_STATUSES, label: "Todas as situações" },
  ...TICKET_STATUSES.map((status) => ({
    value: status,
    label: CUSTOMER_TICKET_STATUS_LABELS[status],
  })),
];

interface TicketFiltersProps {
  term: string;
  onTermChange: (term: string) => void;
  status: TicketsSearch["status"];
  onStatusChange: (status: TicketsSearch["status"]) => void;
}

/** One row: the search, the situation inside "Filtros", and "Novo chamado" last. */
function TicketFilters({ term, onTermChange, status, onStatusChange }: TicketFiltersProps) {
  return (
    <ListToolbar
      action={<NewTicketLink />}
      search={
        <SearchInput
          label="Buscar chamados"
          placeholder="Buscar pelo assunto"
          className="w-full"
          value={term}
          onValueChange={onTermChange}
        />
      }
    >
      <FilterPanel
        groups={[
          {
            key: "status",
            label: "Situação",
            options: STATUS_OPTIONS,
            value: status ?? ALL_STATUSES,
            defaultValue: ALL_STATUSES,
          },
        ]}
        onApply={({ groups }) =>
          onStatusChange(TICKET_STATUSES.find((option) => option === groups.status))
        }
      />
    </ListToolbar>
  );
}

/** Before the first ticket: what this place is, and the way to open one. */
function FirstTicket() {
  return (
    <EmptyState
      icon={HeadphonesRoundSoundIcon}
      title="Você ainda não abriu chamados"
      description="Escolha um assunto ao lado ou abra um chamado. A resposta chega aqui e nas notificações."
      action={<NewTicketLink />}
    />
  );
}

function NoMatch({ onClearFilter }: { onClearFilter: () => void }) {
  return (
    <EmptyState
      icon={HeadphonesRoundSoundIcon}
      title="Nenhum chamado com essa busca ou situação"
      description="Mude a busca ou a situação."
      action={
        <Button variant="secondary" onClick={onClearFilter}>
          Ver todos os chamados
        </Button>
      }
    />
  );
}

interface TicketsSectionProps {
  query: UseQueryResult<TicketPage>;
  isFiltered: boolean;
  filters: TicketFiltersProps;
  onClearFilter: () => void;
  onPageChange: (page: number) => void;
}

/**
 * "Seus chamados": the control row, then the list. While the list loads or fails there is no row,
 * so "Novo chamado" stands alone above it; before the first ticket the empty state offers it.
 */
function TicketsSection({
  query,
  isFiltered,
  filters,
  onClearFilter,
  onPageChange,
}: TicketsSectionProps) {
  const { session } = Route.useRouteContext();
  if (query.isPending) {
    return (
      <>
        <ListToolbar action={<NewTicketLink />} />
        <SupportListSkeleton label="Carregando chamados" />
      </>
    );
  }
  if (query.isError) {
    return (
      <>
        <ListToolbar action={<NewTicketLink />} />
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </>
    );
  }
  const isEmpty = query.data.items.length === 0;
  if (isEmpty && !isFiltered) {
    return <FirstTicket />;
  }
  return (
    <section aria-labelledby="my-tickets-title" className="space-y-4">
      {/* Named for screen readers only: the side cards start level with the search, as on the
          Revendedores tab, which has no title either. */}
      <h2 id="my-tickets-title" className="sr-only">
        Seus chamados
      </h2>
      <TicketFilters {...filters} />
      {isEmpty ? (
        <NoMatch onClearFilter={onClearFilter} />
      ) : (
        <TicketList
          tickets={query.data}
          kind={session.profileKind}
          stale={query.isPlaceholderData}
          onPageChange={onPageChange}
        />
      )}
    </section>
  );
}

function SupportPage() {
  const { session } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const query = useQuery(myTicketsQueryOptions(search));

  function updateSearch(patch: Partial<TicketsSearch>) {
    void navigate({ search: (previous) => ({ ...previous, page: 1, ...patch }), replace: true });
  }

  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (nextQuery) => updateSearch({ query: nextQuery }),
  });

  return (
    <SupportLayout area="platform" kind={session.profileKind}>
      <TicketsSection
        query={query}
        isFiltered={search.status !== undefined || search.query !== undefined}
        filters={{
          term,
          onTermChange: setTerm,
          status: search.status,
          onStatusChange: (status) => updateSearch({ status }),
        }}
        onClearFilter={() => updateSearch({ status: undefined, query: undefined })}
        onPageChange={(page) => updateSearch({ page })}
      />
    </SupportLayout>
  );
}
