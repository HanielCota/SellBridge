import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { AdminPage, AdminPanel, AdminTabs, type AdminTab } from "@/components/admin-console";
import { ModeratedReviewList } from "@/components/admin-reviews/moderated-review-list";
import {
  moderationSearchSchema,
  type ModerationSearch,
} from "@/features/admin-reviews/moderation-search";
import { moderatedReviewsQueryOptions } from "@/features/admin-reviews/reviews.functions";
import { prefetchOnServer } from "@/lib/prefetch";

function queryInput(search: ModerationSearch) {
  return { withCommentOnly: search.withComment, page: search.page };
}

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
    prefetchOnServer(context.queryClient, moderatedReviewsQueryOptions(queryInput(search))),
  head: () => ({ meta: [{ title: "Avaliações (equipe) | SellBridge" }] }),
  component: ReviewModerationPage,
});

/** The comments are what moderation reads, so that view comes first and is the default. */
function reviewTabs(): AdminTab[] {
  return [
    {
      key: "with-comment",
      label: "Com comentário",
      link: { to: "/admin/avaliacoes", search: { withComment: true, page: 1 } },
    },
    {
      key: "all",
      label: "Todas",
      link: { to: "/admin/avaliacoes", search: { withComment: false, page: 1 } },
    },
  ];
}

function useUpdateSearch() {
  const navigate = useNavigate({ from: Route.fullPath });
  return (patch: Partial<ModerationSearch>) =>
    void navigate({
      search: (previous) => ({ ...previous, ...patch }),
      replace: true,
      resetScroll: false,
    });
}

function ReviewModerationPage() {
  const search = Route.useSearch();
  const updateSearch = useUpdateSearch();
  const query = useQuery(moderatedReviewsQueryOptions(queryInput(search)));
  return (
    <AdminPage
      title="Avaliações"
      description="O que os revendedores escreveram sobre os fornecedores. Só a equipe lê os comentários."
      tabs={
        <AdminTabs
          label="Quais avaliações"
          tabs={reviewTabs()}
          current={search.withComment ? "with-comment" : "all"}
        />
      }
    >
      <AdminPanel
        title="Avaliações dos revendedores"
        label="Avaliações dos revendedores"
        description="Da mais recente à mais antiga."
        {...(query.data === undefined ? {} : { count: query.data.total })}
        flush
      >
        <ModeratedReviewList
          query={query}
          showSupplier
          flush
          emptyText={
            search.withComment
              ? "Quando um revendedor comentar uma avaliação, ela aparece aqui."
              : "Quando um revendedor avaliar um fornecedor, a avaliação aparece aqui."
          }
          onPageChange={(page) => updateSearch({ page })}
        />
      </AdminPanel>
    </AdminPage>
  );
}
