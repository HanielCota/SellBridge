import type { ProductAwaitingReview } from "@sellbridge/database/repositories";
import { REVIEW_KIND_LABELS } from "@sellbridge/shared/supplier-product-review";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  AdminDetailLayout,
  AdminPage,
  AdminStatus,
  type AdminBack,
} from "@/components/admin-console";
import { ResubmissionCard } from "@/components/admin-product-review/resubmission-card";
import { ReviewDecision } from "@/components/admin-product-review/review-decision";
import {
  ReviewCatalogPreview,
  ReviewDatasheet,
  ReviewSummary,
} from "@/components/admin-product-review/review-product-preview";
import { REVIEW_KIND_TONES } from "@/components/admin-product-review/review-tones";
import { ErrorState } from "@/components/feedback/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { reviewProductQueryOptions } from "@/features/admin-product-review/review.queries";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";

export const Route = createFileRoute("/_app/admin/fornecedores/analise/$productId")({
  loader: ({ context, params }) =>
    prefetchOnServer(context.queryClient, reviewProductQueryOptions(params.productId)),
  head: () => ({ meta: [{ title: "Analisar produto (equipe) | SellBridge" }] }),
  component: ReviewProductPage,
});

const BACK: AdminBack = { to: "/admin/fornecedores/analise", label: "Produtos em análise" };

function ReviewSkeleton() {
  return (
    <AdminDetailLayout
      aside={<Skeleton className="h-72 rounded-2xl" />}
      main={<Skeleton className="h-96 rounded-2xl" aria-label="Carregando produto" />}
    />
  );
}

function ProductTitle({ product }: { product: ProductAwaitingReview }) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="min-w-0 break-words">
        {product.title.length > 0 ? product.title : "Sem título"}
      </span>
      <AdminStatus
        tone={REVIEW_KIND_TONES[product.kind]}
        label={REVIEW_KIND_LABELS[product.kind]}
      />
    </span>
  );
}

/** After a decision, the next product of the queue opens; the queue itself when it is empty. */
function useGoOn(nextProductId: string | null | undefined) {
  const navigate = useNavigate();
  return () => {
    if (nextProductId === null || nextProductId === undefined) {
      void navigate({ to: "/admin/fornecedores/analise" });
      return;
    }
    void navigate({
      to: "/admin/fornecedores/analise/$productId",
      params: { productId: nextProductId },
    });
  };
}

/**
 * One product under review: the decision first, then what informs it (the last rejection, the
 * catalog preview, the datasheet), with who sent it and its numbers in the side rail.
 */
function ReviewProductPage() {
  const { productId } = Route.useParams();
  const query = useQuery(reviewProductQueryOptions(productId));
  const goOn = useGoOn(query.data?.nextProductId);
  if (query.isPending) {
    return (
      <AdminPage back={BACK} title="Analisar produto">
        <ReviewSkeleton />
      </AdminPage>
    );
  }
  if (query.isError) {
    return (
      <AdminPage back={BACK} title="Analisar produto">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </AdminPage>
    );
  }
  const { product } = query.data;
  return (
    <AdminPage
      back={BACK}
      title={<ProductTitle product={product} />}
      description={`${product.supplierName} · Código ${product.sku}`}
    >
      <AdminDetailLayout
        aside={<ReviewSummary product={product} />}
        main={
          <>
            <ReviewDecision key={product.id} product={product} onDecided={goOn} />
            <ResubmissionCard product={product} />
            <ReviewCatalogPreview product={product} />
            <ReviewDatasheet product={product} />
          </>
        }
      />
    </AdminPage>
  );
}
