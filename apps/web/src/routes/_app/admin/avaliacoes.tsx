import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { PERIOD_PRESETS, REVIEW_TAG_LABELS } from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { AdminPage, AdminPanel } from "@/components/admin-console";
import { ModeratedReviewList } from "@/components/admin-reviews/moderated-review-list";
import { ReviewSummary } from "@/components/admin-reviews/review-summary";
import { FilterPanel, ListToolbar, type FilterGroupSpec } from "@/components/data/list-toolbar";
import { SearchInput } from "@/components/data/search-input";
import { PeriodFilters } from "@/components/reports/period-filters";
import {
  RATING_FILTER_LABELS,
  RATING_FILTERS,
  TAG_FILTERS,
  activeSummaryCard,
  moderationInput,
  moderationSearchSchema,
  type ModerationSearch,
  type RatingFilter,
  type TagFilter,
} from "@/features/admin-reviews/moderation-search";
import { moderatedReviewsQueryOptions } from "@/features/admin-reviews/reviews.functions";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { prefetchOnServer } from "@/lib/prefetch";

/**
 * Supplier reviews of every supplier, for moderation only (`reviews.moderate`: supervisors and
 * admins). Agents land on the inbox, as on the audit page; the server function refuses them too.
 */
export const Route = createFileRoute("/_app/admin/avaliacoes")({
  beforeLoad: ({ context }) => {
    if (!hasStaffPermission(context.session.user.role, "reviews.moderate")) {
      throw redirect({ to: "/admin/chamados" });
    }
  },
  validateSearch: moderationSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps: search }) =>
    prefetchOnServer(context.queryClient, moderatedReviewsQueryOptions(moderationInput(search))),
  head: () => ({ meta: [{ title: "Avaliações (equipe) | SellBridge" }] }),
  component: ReviewModerationPage,
});

const TAG_OPTION_LABELS: Record<TagFilter, string> = { todos: "Todos", ...REVIEW_TAG_LABELS };

function filterGroups(search: ModerationSearch): FilterGroupSpec[] {
  return [
    {
      key: "nota",
      label: "Nota",
      options: RATING_FILTERS.map((value) => ({ value, label: RATING_FILTER_LABELS[value] })),
      value: search.nota,
      defaultValue: "todas",
    },
    {
      key: "criterio",
      label: "Critério",
      options: TAG_FILTERS.map((value) => ({ value, label: TAG_OPTION_LABELS[value] })),
      value: search.criterio,
      defaultValue: "todos",
    },
  ];
}

function toRating(value: string | undefined): RatingFilter {
  return RATING_FILTERS.find((option) => option === value) ?? "todas";
}

function toTag(value: string | undefined): TagFilter {
  return TAG_FILTERS.find((option) => option === value) ?? "todos";
}

function useUpdateSearch() {
  const navigate = useNavigate({ from: Route.fullPath });
  return (patch: Partial<ModerationSearch>) =>
    void navigate({
      search: (previous) => ({ ...previous, page: 1, ...patch }),
      replace: true,
      resetScroll: false,
    });
}

function ReviewFilters({
  search,
  resolved,
  updateSearch,
}: {
  search: ModerationSearch;
  resolved: { fromDate: string; toDate: string } | null;
  updateSearch: (patch: Partial<ModerationSearch>) => void;
}) {
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.fornecedor,
    commitQuery: (value) => updateSearch({ fornecedor: value }),
  });
  return (
    <ListToolbar
      search={
        <SearchInput
          label="Buscar fornecedor"
          placeholder="Nome do fornecedor"
          className="w-full"
          iconClassName="left-3.5"
          inputClassName="pl-10"
          value={term}
          onValueChange={setTerm}
        />
      }
    >
      <PeriodFilters
        search={search}
        presets={PERIOD_PRESETS}
        resolvedFrom={resolved?.fromDate ?? ""}
        resolvedTo={resolved?.toDate ?? ""}
        onChange={(patch) => updateSearch(patch)}
      />
      <FilterPanel
        groups={filterGroups(search)}
        toggles={[
          {
            key: "withComment",
            label: "Só com comentário",
            checked: search.withComment,
            defaultChecked: true,
          },
        ]}
        onApply={({ groups, toggles }) =>
          updateSearch({
            nota: toRating(groups.nota),
            criterio: toTag(groups.criterio),
            withComment: toggles.withComment ?? true,
          })
        }
      />
    </ListToolbar>
  );
}

function ReviewModerationPage() {
  const search = Route.useSearch();
  const updateSearch = useUpdateSearch();
  const query = useQuery(moderatedReviewsQueryOptions(moderationInput(search)));
  const summary = query.data?.summary ?? null;
  return (
    <AdminPage
      title="Avaliações"
      description="O que os revendedores escreveram sobre os fornecedores. Só a equipe lê os comentários."
    >
      <ReviewFilters
        search={search}
        resolved={query.data?.period ?? null}
        updateSearch={updateSearch}
      />
      {summary === null ? null : (
        <ReviewSummary
          summary={summary}
          active={activeSummaryCard(search, summary.topComplaint?.tag ?? null)}
          onShowAll={() => updateSearch({ nota: "todas", criterio: "todos", withComment: false })}
          onShowLow={() => updateSearch({ nota: "baixas", criterio: "todos", withComment: false })}
          onShowComplaint={(tag) =>
            updateSearch({ criterio: tag, nota: "todas", withComment: false })
          }
        />
      )}
      <AdminPanel
        title="Avaliações dos fornecedores"
        label="Avaliações dos fornecedores"
        description="Da mais recente à mais antiga."
        {...(query.data === undefined ? {} : { count: query.data.total })}
        flush
      >
        <ModeratedReviewList
          query={query}
          showSupplier
          flush
          emptyText="Nenhuma avaliação com esses filtros. Troque o período ou limpe os filtros."
          onPageChange={(page) => updateSearch({ page })}
        />
      </AdminPanel>
    </AdminPage>
  );
}
