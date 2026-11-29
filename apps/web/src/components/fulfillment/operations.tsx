import { Icon } from "@/components/icons/icon";
import { LayersIcon } from "@/components/icons/solar";
import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { resolvePeriod } from "@sellbridge/shared/period-range";
import {
  FULFILLMENT_LABELS,
  FULFILLMENT_STATUSES,
  OPERATION_PERIODS,
  OPERATION_STAGES,
  type operationsSearchSchema,
  type OperationsUrlSearch,
} from "@sellbridge/shared/schemas";
import type { z } from "zod";
import { PaginationBar } from "@/components/data/pagination-bar";
import { FilterPanel, ListToolbar, type FilterGroupSpec } from "@/components/data/list-toolbar";
import { SearchInput } from "@/components/data/search-input";
import { SmartDate } from "@/components/data/smart-date";
import { TonePill } from "@/components/data/tone-status";
import { SHIPMENT_DELAY_LABELS } from "@sellbridge/shared/shipment-delay";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { OrderStatusBadge } from "@/components/reports/order-status-badge";
import { PeriodFilters } from "@/components/reports/period-filters";
import { chosenStore, storeFilterGroup } from "@/components/reports/store-filter-group";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { operationsQueryOptions } from "@/features/fulfillment/fulfillment.queries";
import {
  ORDER_TO_FORWARD_LABEL,
  shipmentsSummary,
  toForwardWords,
  waitsToBeForwarded,
} from "@/features/fulfillment/shipment-timeline";
import { attentionCountsQueryOptions } from "@/features/navigation/navigation.queries";
import { ordersToForwardTitle } from "@/components/reports/attention-items";
import { PaymentPill } from "@/components/supplier-payments/supplier-payment-badge";
import { displayBuyerName } from "@/features/orders/buyer-name";
import { orderItemsLabel } from "@/features/orders/order-items-label";
import { storesQueryOptions } from "@/features/stores/stores.queries";
import { useNow } from "@/hooks/use-now";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { FulfillmentDialog } from "./order-dialog";
import {
  ACTION_ICONS,
  ORDER_STATUS_HINTS,
  SHIPMENT_DELAY_HINTS,
} from "@/components/icons/action-icons";
import { Hint, HintedText } from "@/components/ui/hint";

const OverdueIcon = ACTION_ICONS.overdue.icon;

type Search = z.infer<typeof operationsSearchSchema>;
type OperationRowData = Awaited<
  ReturnType<typeof import("@/features/fulfillment/fulfillment.functions").listOperationsFn>
>["items"][number];

const STAGE_OPTIONS: { value: Search["stage"]; label: string }[] = [
  { value: "all", label: "Todas as etapas" },
  { value: "unforwarded", label: ORDER_TO_FORWARD_LABEL },
  ...FULFILLMENT_STATUSES.map((status) => ({ value: status, label: FULFILLMENT_LABELS[status] })),
];

/** The list's query from the page address: what the server filters by. */
export function operationsQuery(search: OperationsUrlSearch): Search {
  return {
    query: search.opQuery ?? "",
    stage: search.stage,
    page: search.opPage,
    period: search.period,
    from: search.from,
    to: search.to,
    store: search.store,
  };
}

/** Orders to forward and follow, filtered from the page address (kept when coming back). */
export function Operations({
  search,
  onChange,
  action,
}: {
  search: OperationsUrlSearch;
  onChange: (patch: Partial<OperationsUrlSearch>) => void;
  /** The page's own action, shown at the end of the filter row. */
  action?: ReactNode;
}) {
  const [opened, setOpened] = useState<OperationRowData | null>(null);
  const query = useQuery(operationsQueryOptions(operationsQuery(search)));
  return (
    <section className="space-y-4" aria-label="Pedidos para enviar">
      <OperationFilters search={search} onChange={onChange} action={action} />
      <OrdersToForwardStrip
        stage={search.stage}
        onShowThem={() => onChange({ stage: "unforwarded", opPage: 1 })}
      />
      {query.isPending ? (
        <Skeleton className="h-64 rounded-3xl" />
      ) : query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : query.data.items.length === 0 ? (
        <EmptyState
          icon={LayersIcon}
          title="Nenhum pedido com esses filtros"
          description="Mude a busca, a etapa, o período ou a loja para ver outros."
        />
      ) : (
        <>
          <ul
            className="surface-card divide-y rounded-3xl bg-card px-5"
            aria-busy={query.isFetching}
          >
            {query.data.items.map((row) => (
              <OperationRow key={row.id} row={row} onOpen={setOpened} />
            ))}
          </ul>
          <PaginationBar
            page={query.data.page}
            totalPages={query.data.totalPages}
            total={query.data.total}
            onPageChange={(opPage) => onChange({ opPage })}
          />
        </>
      )}
      <FulfillmentDialog order={opened} onClose={() => setOpened(null)} />
    </section>
  );
}

/**
 * Above the list while it shows other stages: how many paid orders wait for the reseller, and a
 * way to see only those.
 */
function OrdersToForwardStrip({
  stage,
  onShowThem,
}: {
  stage: Search["stage"];
  onShowThem: () => void;
}) {
  const counts = useQuery(attentionCountsQueryOptions());
  const waiting = counts.data?.ordersToForward ?? 0;
  if (waiting === 0 || stage === "unforwarded") {
    return null;
  }
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-amber-500/10 p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm font-medium text-amber-900 dark:text-amber-200">
        {ordersToForwardTitle(waiting)}
      </p>
      <Button variant="outline" className="w-full sm:w-auto" onClick={onShowThem}>
        Ver só esses
      </Button>
    </div>
  );
}

/** The stage filter: the select of the "Filtros" panel (it has more options than buttons fit). */
function stageGroup(stage: Search["stage"]): FilterGroupSpec {
  return {
    key: "stage",
    label: "Etapa do envio",
    options: STAGE_OPTIONS,
    value: stage,
    defaultValue: "all",
  };
}

/** Sale date, the same control as the reports, with "Tudo" first. */
function OperationPeriodFilters({
  search,
  onChange,
}: {
  search: OperationsUrlSearch;
  onChange: (patch: Partial<OperationsUrlSearch>) => void;
}) {
  const now = useNow();
  // A custom range opens on the last 30 days; "Tudo" has no dates of its own.
  const shown = resolvePeriod(
    { period: search.period === "all" ? "30d" : search.period, from: search.from, to: search.to },
    now,
  );
  return (
    <PeriodFilters
      search={search}
      presets={OPERATION_PERIODS}
      resolvedFrom={shown.fromDate}
      resolvedTo={shown.toDate}
      onChange={(patch) => onChange({ ...patch, opPage: 1 })}
    />
  );
}

/** Search as you type, the period beside it, and stage and store inside "Filtros". */
function OperationFilters({
  search,
  onChange,
  action,
}: {
  search: OperationsUrlSearch;
  onChange: (patch: Partial<OperationsUrlSearch>) => void;
  action: ReactNode;
}) {
  const stores = useQuery(storesQueryOptions());
  const storeOptions = (stores.data?.stores ?? []).map((store) => ({
    id: store.id,
    name: store.shopName,
  }));
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.opQuery,
    commitQuery: (opQuery) => onChange({ opQuery, opPage: 1 }),
  });
  return (
    <ListToolbar
      action={action}
      search={
        <SearchInput
          label="Buscar por pedido ou comprador"
          placeholder="Pedido ou comprador"
          maxLength={100}
          value={term}
          onValueChange={setTerm}
          className="w-full"
        />
      }
    >
      <OperationPeriodFilters search={search} onChange={onChange} />
      <FilterPanel
        groups={[stageGroup(search.stage), storeFilterGroup(search.store, storeOptions)]}
        onApply={({ groups }) =>
          onChange({
            stage: OPERATION_STAGES.find((option) => option === groups.stage) ?? "all",
            store: chosenStore(groups.store),
            opPage: 1,
          })
        }
      />
    </ListToolbar>
  );
}

function toForwardHint(ownItemsOnly: boolean): string {
  if (ownItemsOnly) {
    return "O comprador já pagou. Agora é só preparar o envio.";
  }
  return "O comprador já pagou. Agora é só enviar ao fornecedor.";
}

// Both row actions share one width so the buttons line up down the list.
const ROW_ACTION_WIDTH = "min-w-48";
// A touch darker than the shared muted fill, which read as disabled beside the green button.
const OPEN_ORDER_FILL =
  "bg-[color-mix(in_oklch,var(--muted),var(--foreground)_5%)] hover:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_10%)]";

function OperationRow({
  row,
  onOpen,
}: {
  row: OperationRowData;
  onOpen: (row: OperationRowData) => void;
}) {
  const toForward = waitsToBeForwarded(row);
  return (
    <li className="flex flex-wrap items-center gap-3 py-4 sm:min-h-[7.5625rem]">
      {/* At least 15rem for the order's text: on a phone, status and action wrap below it. */}
      <div className="min-w-0 flex-[1_1_15rem]">
        <p className="font-medium">
          <Link
            to="/pedidos/$orderId"
            params={{ orderId: row.id }}
            search={{ back: "operations" }}
            className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {row.externalOrderId}
          </Link>
        </p>
        <ItemsLine firstTitle={row.firstItemTitle} itemCount={row.itemCount} />
        <p className="text-sm text-muted-foreground">
          {displayBuyerName(row.buyerName)} · {row.storeName} · <SmartDate date={row.orderedAt} />
        </p>
        <ShipmentsLine row={row} />
      </div>
      <div className="flex flex-col items-start gap-1">
        {toForward ? (
          <HintedText label={toForwardHint(row.ownItemsOnly)}>
            <PaymentPill tone="warning">{toForwardWords(row.ownItemsOnly).badge}</PaymentPill>
          </HintedText>
        ) : (
          <HintedText label={ORDER_STATUS_HINTS[row.status] ?? "Situação do pedido"}>
            <OrderStatusBadge status={row.status} />
          </HintedText>
        )}
        {row.stockShort ? <TonePill tone="warning" label="Falta estoque" /> : null}
        {row.openClaim ? <TonePill tone="danger" label="Reclamação aberta" /> : null}
        <ShipmentDelayBadge shipments={row.shipments} />
      </div>
      {toForward ? (
        <Button className={ROW_ACTION_WIDTH} onClick={() => onOpen(row)}>
          {toForwardWords(row.ownItemsOnly).button}
        </Button>
      ) : (
        <Hint label={ACTION_ICONS.openOrder.hint} openOnTap={false}>
          <Button
            variant="outline"
            className={cn(ROW_ACTION_WIDTH, OPEN_ORDER_FILL)}
            onClick={() => onOpen(row)}
          >
            Abrir pedido
          </Button>
        </Hint>
      )}
    </li>
  );
}

/** What sold, so the order is more than its number. */
function ItemsLine({ firstTitle, itemCount }: { firstTitle: string | null; itemCount: number }) {
  const label = orderItemsLabel(firstTitle, itemCount);
  if (label === null) {
    return null;
  }
  return <p className="truncate text-sm">{label}</p>;
}

/** Each parcel's stage, or what to do before there is one; nothing when the badge says it. */
function ShipmentsLine({ row }: { row: OperationRowData }) {
  const line = shipmentsSummary(row.shipments, row.status);
  if (line === null) {
    return null;
  }
  return <p className="mt-1 text-xs text-muted-foreground">{line}</p>;
}

/** The first late parcel of the order, as a warning under its status. */
function ShipmentDelayBadge({ shipments }: { shipments: OperationRowData["shipments"] }) {
  const delay = shipments.find((shipment) => shipment.delay !== null)?.delay;
  if (delay === undefined || delay === null) {
    return null;
  }
  return (
    <HintedText
      label={SHIPMENT_DELAY_HINTS[delay] ?? SHIPMENT_DELAY_LABELS[delay]}
      className="inline-flex items-center gap-1.5 text-footnote font-medium whitespace-nowrap"
    >
      <Icon
        icon={OverdueIcon}
        className="size-3.5 shrink-0 text-amber-600 dark:text-amber-500"
        weight="bold"
        aria-hidden="true"
      />
      {SHIPMENT_DELAY_LABELS[delay]}
    </HintedText>
  );
}
