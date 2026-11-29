import { CheckCircleIcon } from "@/components/icons/solar";
import type { ProductAwaitingReview } from "@sellbridge/database/repositories";
import {
  REVIEW_KIND_LABELS,
  type ReviewQueueSearch,
} from "@sellbridge/shared/supplier-product-review";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ProductVisual } from "@/components/catalog/product-visual";
import { createServerColumnHelper, DataTable } from "@/components/data/data-table";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SearchInput } from "@/components/data/search-input";
import { SmartDate } from "@/components/data/smart-date";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { AdminPanel, AdminStatus } from "@/components/admin-console";
import { ListToolbar } from "@/components/data/list-toolbar";
import { SupplierAreaPage } from "@/components/admin-suppliers/supplier-area-page";
import { CompletenessBadge } from "@/components/supplier-panel/catalog/review-status";
import { Skeleton } from "@/components/ui/skeleton";
import { reviewQueueQueryOptions } from "@/features/admin-product-review/review.queries";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { TERM_HINTS } from "@/components/icons/action-icons";
import { HintedText } from "@/components/ui/hint";
import { REVIEW_KIND_TONES } from "./review-tones";

type QueueResult = UseQueryResult<{
  items: ProductAwaitingReview[];
  page: number;
  totalPages: number;
  total: number;
}>;

function ProductCell({ product }: { product: ProductAwaitingReview }) {
  return (
    <Link
      to="/admin/fornecedores/analise/$productId"
      params={{ productId: product.id }}
      className="flex max-w-[18rem] min-w-0 items-center gap-3 whitespace-normal select-none [-webkit-touch-callout:none]"
    >
      <ProductVisual
        imageUrl={product.imageUrls[0] ?? null}
        title={product.title}
        categoryName={product.categoryName}
        compact
        className="size-11 shrink-0 rounded-xl"
      />
      <span className="min-w-0">
        {/* Names wrap instead of widening the table past the window (narrow laptops). */}
        <span className="line-clamp-2 font-medium [overflow-wrap:anywhere] underline-offset-4 hover:underline">
          {product.title.length > 0 ? product.title : "Sem título"}
        </span>
        <span className="block text-footnote text-muted-foreground">Código {product.sku}</span>
      </span>
    </Link>
  );
}

function SubmittedAt({ product }: { product: ProductAwaitingReview }) {
  if (product.submittedAt === null) {
    return <span className="text-muted-foreground">Sem data</span>;
  }
  return <SmartDate date={product.submittedAt} />;
}

const columnHelper = createServerColumnHelper<ProductAwaitingReview>();
const queueColumns = columnHelper.columns([
  columnHelper.display({
    id: "product",
    header: "Produto",
    cell: (information) => <ProductCell product={information.row.original} />,
  }),
  columnHelper.accessor("supplierName", {
    header: "Fornecedor",
    cell: (information) => (
      <span className="block max-w-[14rem] whitespace-normal [overflow-wrap:anywhere]">
        <span className="line-clamp-2">{information.getValue()}</span>
        <span className="block text-footnote text-muted-foreground">
          {information.row.original.supplierCity} - {information.row.original.supplierState}
        </span>
      </span>
    ),
  }),
  columnHelper.accessor("kind", {
    header: () => (
      <HintedText label={TERM_HINTS.reviewKind} className="hinted-term">
        Tipo
      </HintedText>
    ),
    cell: (information) => (
      <AdminStatus
        tone={REVIEW_KIND_TONES[information.getValue()]}
        label={REVIEW_KIND_LABELS[information.getValue()]}
      />
    ),
  }),
  columnHelper.display({
    id: "completeness",
    header: () => (
      <HintedText label={TERM_HINTS.completeness} className="hinted-term">
        Completude
      </HintedText>
    ),
    cell: (information) => (
      <CompletenessBadge
        score={information.row.original.completeness.score}
        blocking={information.row.original.completeness.blocking.length}
      />
    ),
  }),
  columnHelper.display({
    id: "submittedAt",
    header: "Enviado",
    cell: (information) => <SubmittedAt product={information.row.original} />,
  }),
]);

function MobileRow({ product }: { product: ProductAwaitingReview }) {
  return (
    <div className="space-y-2">
      <ProductCell product={product} />
      <p className="text-sm text-muted-foreground">
        {product.supplierName} · <SubmittedAt product={product} />
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <AdminStatus
          tone={REVIEW_KIND_TONES[product.kind]}
          label={REVIEW_KIND_LABELS[product.kind]}
        />
        <CompletenessBadge
          score={product.completeness.score}
          blocking={product.completeness.blocking.length}
        />
      </div>
    </div>
  );
}

function QueueEmpty({ searching }: { searching: boolean }) {
  if (searching) {
    return (
      <EmptyState
        bare
        icon={CheckCircleIcon}
        title="Nenhum produto em análise com essa busca"
        description="Busque por outro título, código ou fornecedor."
      />
    );
  }
  return (
    <EmptyState
      bare
      icon={CheckCircleIcon}
      title="Nenhum produto em análise"
      description="Os produtos enviados pelos fornecedores aparecem aqui."
    />
  );
}

function QueueTable({
  query,
  searching,
  onPageChange,
}: {
  query: QueueResult;
  searching: boolean;
  onPageChange: (page: number) => void;
}) {
  if (query.isPending) {
    return (
      <div className="p-5">
        <Skeleton className="h-64 rounded-xl" aria-label="Carregando produtos em análise" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="p-4">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (query.data.items.length === 0) {
    return <QueueEmpty searching={searching} />;
  }
  return (
    <DataTable
      columns={queueColumns}
      data={query.data.items}
      caption="Produtos em análise, do mais antigo ao mais novo"
      getRowId={(row) => row.id}
      bare
      renderMobileRow={(row) => <MobileRow product={row} />}
      footer={
        <PaginationBar
          page={query.data.page}
          totalPages={query.data.totalPages}
          total={query.data.total}
          itemLabel={{ one: "produto", other: "produtos" }}
          onPageChange={onPageChange}
        />
      }
    />
  );
}

interface ReviewQueueProps {
  search: ReviewQueueSearch;
  onSearch: (query: string | undefined) => void;
  onPageChange: (page: number) => void;
}

/** Products the suppliers sent for review, oldest first: the reviewer works from the top. */
export function ReviewQueue({ search, onSearch, onPageChange }: ReviewQueueProps) {
  const query = useQuery(reviewQueueQueryOptions(search));
  const { term, setTerm } = useUrlSearchQuery({ urlQuery: search.query, commitQuery: onSearch });
  return (
    <SupplierAreaPage view="products-review">
      <ListToolbar
        search={
          <SearchInput
            label="Buscar produtos em análise"
            placeholder="Título, código ou fornecedor"
            className="w-full"
            value={term}
            onValueChange={setTerm}
          />
        }
      />
      <AdminPanel
        title="Produtos em análise"
        description="Do mais antigo ao mais novo: comece pelo topo."
        {...(query.data === undefined ? {} : { count: query.data.total })}
        flush
      >
        <div aria-busy={query.isFetching}>
          <QueueTable
            query={query}
            searching={(search.query ?? "") !== ""}
            onPageChange={onPageChange}
          />
        </div>
      </AdminPanel>
    </SupplierAreaPage>
  );
}
