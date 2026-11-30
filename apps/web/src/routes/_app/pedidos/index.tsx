import { AddIcon, BillIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import {
  operationsUrlSearchSchema,
  orderReviewSearchSchema,
  REVIEW_FILTER_LABELS,
  REVIEW_FILTERS,
  type OrderReviewSearch,
} from "@sellbridge/shared/schemas";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useCallback, useState, type ReactNode } from "react";
import type { z } from "zod";
import { FilterPanel, ListToolbar } from "@/components/data/list-toolbar";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SearchInput } from "@/components/data/search-input";
import { SmartDate } from "@/components/data/smart-date";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { Operations, operationsQuery } from "@/components/fulfillment/operations";
import { OrderTracking } from "@/components/tracking/order-tracking";
import { ManualSaleDialog } from "@/components/manual-sales/manual-sale-dialog";
import { ReviewAction } from "@/components/orders/review-action";
import { ReviewDialog, type ReviewTarget } from "@/components/orders/review-dialog";
import { OrderStatusBadge } from "@/components/reports/order-status-badge";
import { ORDER_STATUS_HINTS } from "@/components/icons/action-icons";
import { HintedText } from "@/components/ui/hint";
import { SupplierLogo } from "@/components/suppliers/supplier-logo";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { operationsQueryOptions } from "@/features/fulfillment/fulfillment.queries";
import { attentionCountsQueryOptions } from "@/features/navigation/navigation.queries";
import type { listOrderReviews } from "@/features/orders/orders.functions";
import { orderReviewsQueryOptions } from "@/features/orders/orders.queries";
import {
  orderTrackingQueryOptions,
  parcelsInTransitQueryOptions,
} from "@/features/tracking/order-tracking.queries";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";
import { cn } from "@/lib/utils";

type OrderReviewRow = Awaited<ReturnType<typeof listOrderReviews>>["items"][number];

const ordersSearchSchema = orderReviewSearchSchema.extend(operationsUrlSearchSchema.shape);
type OrdersSearch = z.infer<typeof ordersSearchSchema>;

/** Only the reviews tab's own params: an operations filter must not refetch the hidden tab. */
function reviewsSearch(search: OrdersSearch): OrderReviewSearch {
  return {
    review: search.review,
    query: search.query,
    page: search.page,
    pageSize: search.pageSize,
  };
}

/** The list and, opened from an order, its parcels: fetched together, not one after the other. */
async function prefetchTracking(queryClient: QueryClient, trackOrder: string | undefined) {
  const order =
    trackOrder === undefined
      ? Promise.resolve()
      : prefetchOnServer(queryClient, orderTrackingQueryOptions(trackOrder));
  await Promise.all([prefetchOnServer(queryClient, parcelsInTransitQueryOptions()), order]);
}

export const Route = createFileRoute("/_app/pedidos/")({
  validateSearch: ordersSearchSchema,
  loaderDeps: ({ search }) => search,
  // Only the visible tab is loaded, and with the same key its list reads.
  loader: ({ context, deps: search }) => {
    if (search.view === "reviews") {
      return prefetchOnServer(context.queryClient, orderReviewsQueryOptions(reviewsSearch(search)));
    }
    if (search.view === "tracking") {
      return prefetchTracking(context.queryClient, search.trackOrder);
    }
    // The "pedidos pagos esperando" notice reads its own count: fetched with the list, so it
    // arrives with the page instead of popping in a moment later.
    return Promise.all([
      prefetchOnServer(context.queryClient, operationsQueryOptions(operationsQuery(search))),
      prefetchOnServer(context.queryClient, attentionCountsQueryOptions()),
    ]);
  },
  head: () => ({ meta: [{ title: "Pedidos | SellBridge" }] }),
  component: OrdersPage,
});

function useOrdersNavigation() {
  const navigate = useNavigate({ from: Route.fullPath });
  return useCallback(
    (patch: Partial<OrderReviewSearch>) =>
      void navigate({ search: (previous) => ({ ...previous, page: 1, ...patch }), replace: true }),
    [navigate],
  );
}

/** What each part of Pedidos is for; the parts themselves are entries under Pedidos in the menu. */
const VIEW_DESCRIPTIONS: Readonly<Record<OrdersSearch["view"], string>> = {
  operations: "Mande os pedidos aos fornecedores e acompanhe até a entrega.",
  reviews: "Avalie os fornecedores pelos pedidos entregues.",
  tracking: "Acompanhe onde está cada envio.",
};

/** Sales from Shopee and TikTok Shop, which have no integration yet, are registered by hand. */
function ManualSaleButton({ onOpen }: { onOpen: () => void }) {
  return (
    <Button type="button" onClick={onOpen}>
      <Icon icon={AddIcon} aria-hidden="true" />
      Registrar venda manual
    </Button>
  );
}

function OrdersPage() {
  const [target, setTarget] = useState<ReviewTarget | null>(null);
  const [manualSaleOpen, setManualSaleOpen] = useState(false);
  const manualSaleButton = <ManualSaleButton onOpen={() => setManualSaleOpen(true)} />;
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  // The tab and the operations filters live in the address: coming back from an order keeps them.
  const updateOperations = useCallback(
    (patch: Partial<OrdersSearch>) => {
      // A search typed just before opening an order lands late: it must not pull the page back.
      if (!/^\/pedidos\/?$/.test(router.latestLocation.pathname)) return;
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      });
    },
    [navigate, router],
  );
  return (
    <>
      <PageHeader title="Pedidos" description={VIEW_DESCRIPTIONS[search.view]} />
      {search.view === "operations" ? (
        <Operations search={search} onChange={updateOperations} action={manualSaleButton} />
      ) : null}
      {search.view === "reviews" ? (
        <>
          <OrderFilters action={manualSaleButton} />
          <OrderList onReview={setTarget} />
        </>
      ) : null}
      {search.view === "tracking" ? (
        <OrderTracking
          action={manualSaleButton}
          trackOrder={search.trackOrder}
          onTrackOrder={(trackOrder) => updateOperations({ trackOrder })}
        />
      ) : null}
      <ManualSaleDialog open={manualSaleOpen} onOpenChange={setManualSaleOpen} />
      <ReviewDialog
        target={target}
        onOpenChange={(open) => {
          if (!open) {
            setTarget(null);
          }
        }}
      />
    </>
  );
}

const REVIEW_GROUP_OPTIONS = REVIEW_FILTERS.map((value) => ({
  value,
  label: REVIEW_FILTER_LABELS[value],
}));

/**
 * Search on the left; which orders to show (to review, reviewed, all) inside "Filtros"; the page's
 * action last, as on every Pedidos view.
 */
function OrderFilters({ action }: { action: ReactNode }) {
  const search = Route.useSearch();
  const updateSearch = useOrdersNavigation();
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (query) => updateSearch({ query }),
  });
  return (
    <ListToolbar
      action={action}
      search={
        <SearchInput
          label="Buscar pedido"
          placeholder="Buscar por pedido ou fornecedor"
          className="w-full"
          value={term}
          onValueChange={setTerm}
        />
      }
    >
      <FilterPanel
        groups={[
          {
            key: "review",
            label: "Avaliação",
            options: REVIEW_GROUP_OPTIONS,
            value: search.review,
            defaultValue: "pending",
          },
        ]}
        onApply={({ groups }) =>
          updateSearch({
            review: REVIEW_FILTERS.find((option) => option === groups.review) ?? "pending",
          })
        }
      />
    </ListToolbar>
  );
}

function OrderRow({
  row,
  onReview,
}: {
  row: OrderReviewRow;
  onReview: (target: ReviewTarget) => void;
}) {
  return (
    <li
      // The hover tint is an inset, rounded layer: an edge-to-edge row background would
      // spill past the card's rounded corners and stretch the inset dividers.
      className="group/row relative isolate flex items-center gap-3 py-4 sm:min-h-[7.5625rem] before:pointer-events-none before:absolute before:-inset-x-2.5 before:inset-y-1 before:-z-10 before:rounded-2xl before:bg-foreground/[0.03] before:opacity-0 before:transition-opacity before:duration-150 hover:before:opacity-100 sm:gap-4"
    >
      <SupplierLogo name={row.supplierName} logoUrl={row.supplierLogoUrl} />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="truncate font-medium" title={row.supplierName}>
          {row.supplierName}
        </p>
        <p className="truncate text-sm" title={row.items}>
          {row.units} {row.units === 1 ? "unidade" : "unidades"} · {row.items}
        </p>
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          {/* Long marketplace order numbers and store names wrap instead of hitting the badge. */}
          <span className="min-w-0 wrap-anywhere">{row.externalOrderId}</span>
          <span aria-hidden="true">·</span>
          <span className="min-w-0 wrap-anywhere">{row.storeName}</span>
          <span aria-hidden="true">·</span>
          <SmartDate date={row.orderedAt} />
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row sm:items-center sm:gap-4">
        <HintedText label={ORDER_STATUS_HINTS[row.status] ?? "Situação do pedido"}>
          <OrderStatusBadge status={row.status} />
        </HintedText>
        <ReviewAction
          target={{
            orderId: row.orderId,
            externalOrderId: row.externalOrderId,
            supplierId: row.supplierId,
            supplierName: row.supplierName,
            review: row.review,
          }}
          canReview={row.canReview}
          onReview={onReview}
        />
      </div>
    </li>
  );
}

const EMPTY_MESSAGES: Record<OrderReviewSearch["review"], { title: string; description: string }> =
  {
    pending: {
      title: "Nenhum pedido esperando avaliação",
      description:
        "Quando um pedido for entregue, ele aparece aqui para você avaliar o fornecedor.",
    },
    done: {
      title: "Você ainda não avaliou pedidos",
      description: "Avalie os pedidos entregues para formar a nota dos fornecedores.",
    },
    all: {
      title: "Nenhum pedido ainda",
      description: "As vendas das suas lojas conectadas aparecem aqui.",
    },
  };

const SKELETON_ROWS = ["a", "b", "c", "d", "e"];

/** The list in its own shape while it loads: logo, three lines, the status and the button. */
function OrderListSkeleton() {
  return (
    <output
      aria-label="Carregando pedidos"
      className="surface-card block divide-y rounded-3xl bg-card px-5"
    >
      {SKELETON_ROWS.map((key) => (
        <div key={key} className="flex items-center gap-3 py-4 sm:min-h-[7.5625rem] sm:gap-4">
          <Skeleton className="size-11 shrink-0 rounded-lg" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-4 w-72 max-w-full" />
            <Skeleton className="h-3.5 w-56 max-w-full" />
          </div>
          <Skeleton className="hidden h-6 w-20 rounded-full sm:block" />
          <Skeleton className="h-9 w-24 rounded-xl" />
        </div>
      ))}
    </output>
  );
}

function OrderList({ onReview }: { onReview: (target: ReviewTarget) => void }) {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const query = useQuery(orderReviewsQueryOptions(reviewsSearch(search)));

  if (query.isPending) {
    return <OrderListSkeleton />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (query.data.items.length === 0) {
    const message = search.query
      ? { title: "Nenhum pedido com essa busca", description: "Tente outro número ou fornecedor." }
      : EMPTY_MESSAGES[search.review];
    return <EmptyState icon={BillIcon} {...message} />;
  }
  return (
    <div className="space-y-4" aria-busy={query.isFetching}>
      {/* A new set of rows (filter, page) enters again; the same rows refreshed stay still, and
          old rows dim while the next set loads. */}
      <ul
        key={query.data.items.map((row) => `${row.orderId}:${row.supplierId}`).join()}
        className={cn(
          "motion-rise motion-list surface-card divide-y rounded-3xl bg-card px-5 transition-opacity motion-reduce:transition-none",
          query.isPlaceholderData && "opacity-60",
        )}
      >
        {query.data.items.map((row) => (
          <OrderRow key={`${row.orderId}:${row.supplierId}`} row={row} onReview={onReview} />
        ))}
      </ul>
      <PaginationBar
        page={query.data.page}
        totalPages={query.data.totalPages}
        total={query.data.total}
        onPageChange={(page) => void navigate({ search: { ...search, page } })}
      />
    </div>
  );
}
