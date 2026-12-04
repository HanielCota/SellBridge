import { StarIcon } from "@/components/icons/solar";
import type { ModeratedSupplierReview } from "@sellbridge/database/repositories";
import type { Paginated } from "@sellbridge/shared/schemas";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { AdminRows, AdminStatus, type AdminTone } from "@/components/admin-console";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SmartDate } from "@/components/data/smart-date";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { AdminRowsSkeleton } from "@/components/admin-console/admin-rows-skeleton";
import {
  hasComment,
  hasNoReviews,
  reviewReasons,
} from "@/features/admin-reviews/moderated-reviews";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

/** Low ratings are what moderation reads first: they stand out in the list. */
function ratingTone(rating: number): AdminTone {
  if (rating <= 2) {
    return "danger";
  }
  if (rating === 3) {
    return "warning";
  }
  return "success";
}

function RatingStatus({ rating }: { rating: number }) {
  return <AdminStatus tone={ratingTone(rating)} label={`Nota ${rating} de 5`} />;
}

function ReviewComment({ comment }: { comment: string }) {
  if (!hasComment(comment)) {
    return <p className="text-sm text-muted-foreground">Sem comentário.</p>;
  }
  return <p className="max-w-[70ch] text-sm break-words whitespace-pre-line">{comment}</p>;
}

/** One review: who was rated (on the all-suppliers page), the rating, the words, the order. */
function ReviewRow({
  review,
  showSupplier,
  flush,
}: {
  review: ModeratedSupplierReview;
  showSupplier: boolean;
  flush: boolean;
}) {
  const reasons = reviewReasons(review.tags);
  return (
    <li className={cn("space-y-2", flush ? "px-5 py-4" : "py-4 first:pt-0 last:pb-0")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {showSupplier ? (
          <span className="min-w-0 truncate text-sm font-medium">{review.supplierName}</span>
        ) : null}
        <RatingStatus rating={review.rating} />
        <SmartDate
          date={review.createdAt}
          className="ms-auto shrink-0 text-footnote text-muted-foreground"
        />
      </div>
      <ReviewComment comment={review.comment} />
      {reasons.length > 0 ? (
        <ul aria-label="Critérios marcados" className="flex flex-wrap gap-1.5">
          {reasons.map((reason) => (
            <li key={reason.label}>
              <AdminStatus
                tone={reason.praise ? "success" : "danger"}
                label={`${reason.praise ? "Elogio" : "Reclamação"}: ${reason.label}`}
                dot={false}
              />
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-footnote break-words text-muted-foreground">
        {review.storeName} · pedido {review.externalOrderId}
      </p>
    </li>
  );
}

interface ModeratedReviewListProps {
  query: UseQueryResult<Paginated<ModeratedSupplierReview>>;
  /** The all-suppliers page names the supplier on each review; a supplier's own page does not. */
  showSupplier: boolean;
  /** What to say when nothing matches, in the words of the screen that shows the list. */
  emptyText: string;
  onPageChange: (page: number) => void;
  /** Inside a flush `AdminPanel`: rows run edge to edge and bring their own padding. */
  flush?: boolean;
}

function ReviewListState({
  query,
  emptyText,
  flush,
}: Pick<ModeratedReviewListProps, "query" | "emptyText"> & { flush: boolean }): ReactNode {
  if (query.isPending) {
    return (
      <div className={flush ? undefined : "surface-card overflow-hidden rounded-2xl bg-card"}>
        <AdminRowsSkeleton label="Carregando avaliações" rows={4} />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className={flush ? "p-4" : undefined}>
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (!flush) {
    return <p className="text-footnote text-muted-foreground">{emptyText}</p>;
  }
  return (
    <EmptyState bare icon={StarIcon} title="Nenhuma avaliação para ler" description={emptyText} />
  );
}

/** Reviews as moderation reads them, shared by `/admin/avaliacoes` and the supplier page. */
export function ModeratedReviewList({
  query,
  showSupplier,
  emptyText,
  onPageChange,
  flush = false,
}: ModeratedReviewListProps) {
  if (query.data === undefined || hasNoReviews(query.data)) {
    return <ReviewListState query={query} emptyText={emptyText} flush={flush} />;
  }
  const rows = query.data.items.map((review) => (
    <ReviewRow key={review.id} review={review} showSupplier={showSupplier} flush={flush} />
  ));
  return (
    <div className={flush ? undefined : "space-y-5"}>
      {flush ? (
        <AdminRows label="Avaliações">{rows}</AdminRows>
      ) : (
        <ul className="divide-y">{rows}</ul>
      )}
      <div className={flush ? "border-t px-6 py-3" : undefined}>
        <PaginationBar
          page={query.data.page}
          totalPages={query.data.totalPages}
          total={query.data.total}
          onPageChange={onPageChange}
        />
      </div>
    </div>
  );
}
