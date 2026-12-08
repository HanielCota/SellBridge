import { AddIcon, Chart2Icon, ChatLineIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { ProfileKind } from "@sellbridge/shared/profile-kind";
import type { ReactNode } from "react";
import {
  TICKET_STATUSES,
  type SupplierConversationsSearch,
  type TicketStatus,
} from "@sellbridge/shared/schemas";
import {
  CONVERSATION_STATUS_LABELS,
  SUPPLIER_CONVERSATION_TOPIC_IDS,
  SUPPLIER_CONVERSATION_TOPIC_LABELS,
  type ConversationSide,
} from "@sellbridge/shared/supplier-conversation-topics";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { SupplierNoticeButton } from "./supplier-notice-dialog";
import { FilterPanel, ListToolbar, type FilterGroupSpec } from "@/components/data/list-toolbar";
import { SearchInput } from "@/components/data/search-input";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { SupportLayout } from "@/components/support/support-layout";
import { ConversationList } from "@/components/supplier-support/conversation-list";
import { SupportListSkeleton } from "@/components/support/ticket-list";
import { conversationsLabel } from "@/components/supplier-support/support-area-tabs";
import { Button } from "@/components/ui/button";
import { myConversationsQueryOptions } from "@/features/supplier-support/supplier-support.queries";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";

const DESCRIPTIONS: Record<ProfileKind, string> = {
  seller: "Fale com o fornecedor de cada loja sobre pedidos, trocas e estoque.",
  supplier:
    "Conversas com as lojas que vendem seus produtos: responda ou comece uma. Telefone, e-mail e redes sociais não podem ser enviados.",
};

function NewConversationButton() {
  return (
    <Button asChild>
      <Link to="/suporte/fornecedores/novo">
        <Icon icon={AddIcon} aria-hidden="true" />
        Falar com um fornecedor
      </Link>
    </Button>
  );
}

/** A supplier writes first to a store that sells its products. */
function NewResellerConversationButton() {
  return (
    <Button asChild>
      <Link to="/suporte/revendedores/novo">
        <Icon icon={AddIcon} aria-hidden="true" />
        Falar com um revendedor
      </Link>
    </Button>
  );
}

/** The supplier's way to its answering report, beside its new-conversation button. */
function ReportButton() {
  return (
    <Button asChild variant="outline">
      <Link to="/suporte/revendedores/relatorio">
        <Icon icon={Chart2Icon} aria-hidden="true" />
        Ver relatório
      </Link>
    </Button>
  );
}

function NoConversations({ kind, isFiltered }: { kind: ProfileKind; isFiltered: boolean }) {
  if (isFiltered) {
    return (
      <EmptyState
        icon={ChatLineIcon}
        title="Nenhuma conversa com esses filtros"
        description={
          kind === "supplier" ? "Mude a busca ou o assunto." : "Mude a busca ou a situação."
        }
      />
    );
  }
  if (kind === "supplier") {
    return (
      <EmptyState
        icon={ChatLineIcon}
        title="Nenhuma conversa com revendedores ainda"
        description="Quando uma loja que vende seus produtos escrever, a conversa aparece aqui e você recebe um aviso. Você também pode escrever primeiro."
        action={<NewResellerConversationButton />}
      />
    );
  }
  return (
    <EmptyState
      icon={ChatLineIcon}
      title="Você ainda não falou com fornecedores"
      description="Escolha a loja, o assunto e escreva. O fornecedor responde por aqui."
      action={<NewConversationButton />}
    />
  );
}

type ConversationCounts = Record<TicketStatus, number>;

/** The supplier's queue, in the order the work moves: what waits for it, then the rest. */
const QUEUE_TABS: readonly TicketStatus[] = ["open", "answered", "closed"];

const EMPTY_TABS: Record<TicketStatus, { title: string; description: string }> = {
  open: {
    title: "Nada a fazer agora",
    description: "Quando uma loja escrever ou responder, a conversa aparece aqui.",
  },
  answered: {
    title: "Nenhuma conversa em andamento",
    description: "Aqui ficam as conversas que você respondeu e que esperam a loja.",
  },
  closed: {
    title: "Nenhuma conversa finalizada",
    description: "As conversas que você ou a loja finalizarem ficam guardadas aqui.",
  },
};

/** The filter panel's "no filter" choice; it maps back to undefined in the address. */
const ALL = "all";

type ChangeSearch = (patch: Partial<SupplierConversationsSearch>) => void;

function SearchField({
  search,
  placeholder,
  onChange,
}: {
  search: SupplierConversationsSearch;
  placeholder: string;
  onChange: ChangeSearch;
}) {
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (query) => onChange({ query }),
  });
  return (
    <SearchInput
      label="Buscar conversas"
      placeholder={placeholder}
      className="w-full"
      value={term}
      onValueChange={setTerm}
    />
  );
}

/** One of the ticket statuses, or undefined for "all" and anything unknown. */
function statusOf(value: string | undefined): TicketStatus | undefined {
  return TICKET_STATUSES.find((status) => status === value);
}

/** A store's conversations: the search, and the status inside "Filtros". */
function ResellerFilters({
  search,
  onChange,
  action,
}: {
  search: SupplierConversationsSearch;
  onChange: ChangeSearch;
  action: ReactNode;
}) {
  const statusGroup: FilterGroupSpec = {
    key: "status",
    label: "Situação",
    options: [
      { value: ALL, label: "Todas as situações" },
      ...TICKET_STATUSES.map((status) => ({
        value: status,
        label: CONVERSATION_STATUS_LABELS.reseller[status],
      })),
    ],
    value: search.status ?? ALL,
    defaultValue: ALL,
  };
  return (
    <ListToolbar
      action={action}
      search={
        <SearchField
          search={search}
          placeholder="Buscar assunto, loja ou pedido"
          onChange={onChange}
        />
      }
    >
      <FilterPanel
        groups={[statusGroup]}
        onApply={({ groups }) => onChange({ status: statusOf(groups.status) })}
      />
    </ListToolbar>
  );
}

/**
 * The supplier's queue: A fazer, Em andamento and Finalizado (each with how many conversations it
 * holds under the topic and search picked) and the topic, both inside "Filtros".
 */
function supplierQueueGroups(
  search: SupplierConversationsSearch,
  counts: ConversationCounts,
): FilterGroupSpec[] {
  const statusGroup: FilterGroupSpec = {
    key: "status",
    label: "Situação",
    options: QUEUE_TABS.map((status) => ({
      value: status,
      label: `${CONVERSATION_STATUS_LABELS.supplier[status]} · ${counts[status]}`,
    })),
    value: search.status ?? "open",
    defaultValue: "open",
  };
  const topicGroup: FilterGroupSpec = {
    key: "assunto",
    label: "Assunto",
    options: [
      { value: ALL, label: "Todos os assuntos" },
      ...SUPPLIER_CONVERSATION_TOPIC_IDS.map((topic) => ({
        value: topic,
        label: SUPPLIER_CONVERSATION_TOPIC_LABELS[topic],
      })),
    ],
    value: search.assunto ?? ALL,
    defaultValue: ALL,
  };
  return [statusGroup, topicGroup];
}

function SupplierQueueFilters({
  search,
  counts,
  onChange,
  action,
}: {
  search: SupplierConversationsSearch;
  counts: ConversationCounts;
  onChange: ChangeSearch;
  action: ReactNode;
}) {
  return (
    <ListToolbar
      action={action}
      search={
        <SearchField
          search={search}
          placeholder="Buscar assunto, loja ou pedido"
          onChange={onChange}
        />
      }
    >
      <FilterPanel
        groups={supplierQueueGroups(search, counts)}
        onApply={({ groups }) =>
          onChange({
            status: statusOf(groups.status) ?? "open",
            assunto: SUPPLIER_CONVERSATION_TOPIC_IDS.find((topic) => topic === groups.assunto),
          })
        }
      />
    </ListToolbar>
  );
}

interface ConversationFiltersProps {
  search: SupplierConversationsSearch;
  side: ConversationSide;
  counts: ConversationCounts;
  onChange: (patch: Partial<SupplierConversationsSearch>) => void;
  /** The page's action ("Nova conversa", "Relatório"), at the end of the row. */
  action: ReactNode;
}

function ConversationFilters({ search, side, counts, onChange, action }: ConversationFiltersProps) {
  if (side === "supplier") {
    return (
      <SupplierQueueFilters search={search} counts={counts} onChange={onChange} action={action} />
    );
  }
  return <ResellerFilters search={search} onChange={onChange} action={action} />;
}

function totalOf(counts: ConversationCounts): number {
  return counts.open + counts.answered + counts.closed;
}

function EmptyResults({
  kind,
  side,
  search,
}: {
  kind: ProfileKind;
  side: ConversationSide;
  search: SupplierConversationsSearch;
}) {
  if (side === "supplier" && search.query === undefined && search.assunto !== undefined) {
    const tab = CONVERSATION_STATUS_LABELS.supplier[search.status ?? "open"];
    return (
      <EmptyState
        icon={ChatLineIcon}
        title={`Nenhuma conversa de ${SUPPLIER_CONVERSATION_TOPIC_LABELS[search.assunto]} em ${tab}`}
        description="Escolha Todos os assuntos para ver as outras conversas."
      />
    );
  }
  if (side === "supplier" && search.query === undefined) {
    const empty = EMPTY_TABS[search.status ?? "open"];
    return <EmptyState icon={ChatLineIcon} title={empty.title} description={empty.description} />;
  }
  return <NoConversations kind={kind} isFiltered />;
}

function ConversationResults({
  kind,
  search,
  onChange,
}: {
  kind: ProfileKind;
  search: SupplierConversationsSearch;
  onChange: (patch: Partial<SupplierConversationsSearch>) => void;
}) {
  const action = <ConversationsAction kind={kind} />;
  const query = useQuery(myConversationsQueryOptions(search));
  // While loading, failing or empty there is no filter row: the action stands on its own there.
  if (query.isPending) {
    return (
      <div className="space-y-4">
        <ListToolbar action={action} />
        <SupportListSkeleton label="Carregando conversas" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="space-y-4">
        <ListToolbar action={action} />
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const { side, counts } = query.data;
  const hasNoSearch = search.query === undefined && search.assunto === undefined;
  // A supplier's tab may be empty while others are not: only an empty inbox gets the welcome.
  const hasNone =
    side === "supplier"
      ? totalOf(counts) === 0 && hasNoSearch
      : query.data.items.length === 0 && search.status === undefined && hasNoSearch;
  if (hasNone) {
    return <NoConversations kind={kind} isFiltered={false} />;
  }
  // The toolbar stays with the list it filters, closer than the page's sections.
  return (
    <div className="space-y-4">
      <ConversationFilters
        search={search}
        side={side}
        counts={counts}
        onChange={onChange}
        action={action}
      />
      {query.data.items.length === 0 ? (
        <EmptyResults kind={kind} side={side} search={search} />
      ) : (
        <ConversationList
          side={side}
          page={query.data}
          stale={query.isPlaceholderData}
          onPageChange={(page) => onChange({ page })}
        />
      )}
    </div>
  );
}

/** Both sides start a conversation from the list toolbar. */
function ConversationsAction({ kind }: { kind: ProfileKind }) {
  if (kind === "seller") {
    return <NewConversationButton />;
  }
  return <NewResellerConversationButton />;
}

/**
 * The page intro; a supplier also gets its whole-inbox actions (the notice to every store and the
 * report) beside it, so the toolbar keeps the search on one row with a single main action.
 */
function ConversationsIntro({ kind }: { kind: ProfileKind }) {
  const description = <p className="text-sm text-muted-foreground">{DESCRIPTIONS[kind]}</p>;
  if (kind === "seller") {
    return description;
  }
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1">{description}</div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <SupplierNoticeButton />
        <ReportButton />
      </div>
    </div>
  );
}

/** "Fornecedores" for a store, "Revendedores" for a supplier: the same inbox, per side. */
export function ConversationsPage({
  kind,
  search,
  onSearchChange,
}: {
  kind: ProfileKind;
  search: SupplierConversationsSearch;
  onSearchChange: (patch: Partial<SupplierConversationsSearch>) => void;
}) {
  return (
    <SupportLayout area="conversations" kind={kind}>
      <h2 className="sr-only">{conversationsLabel(kind)}</h2>
      <ConversationsIntro kind={kind} />
      <ConversationResults kind={kind} search={search} onChange={onSearchChange} />
    </SupportLayout>
  );
}
