import { CheckCircleIcon, LayersIcon, MagniferIcon } from "@/components/icons/solar";
import type { SupplierOrdersUrlSearch } from "@sellbridge/shared/supplier-panel-orders-schema";
import type { SupplierOrderTab } from "@sellbridge/shared/supplier-panel-orders-tabs";
import { keepPreviousData, type UseQueryResult, useQuery } from "@tanstack/react-query";
import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { PaginationBar } from "@/components/data/pagination-bar";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { activeOrderFilterCount } from "@/features/supplier-panel/orders/active-filters";
import type { BatchAcceptReport } from "@/features/supplier-panel/orders/batch-accept";
import type { BatchLabelsReport } from "@/features/supplier-panel/orders/batch-labels";
import {
  shipmentFiltersOf,
  supplierShipmentsQueryOptions,
} from "@/features/supplier-panel/orders/orders.queries";
import {
  type SupplierOrderRow,
  type SupplierOrdersPage,
  useAdvanceShipment,
} from "@/features/supplier-panel/orders/use-order-actions";
import { toggled, withAll } from "@/features/supplier-panel/orders/selection";
import { useNow } from "@/hooks/use-now";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { BatchAcceptBar, BatchAcceptResult, type LabelsDone } from "./batch-accept-bar";
import { BatchLabelsResult } from "./batch-labels-result";
import { NextStepBar } from "./next-step-bar";
import { OrderFilters } from "./order-filters";
import { OrderQueueTable, type QueueRowContext } from "./order-queue-table";
import { ShipmentPanelDialog } from "./shipment-panel-dialog";

/** Tabs with parcels to accept or labels to print, so the batch checkboxes show. */
const SELECTABLE_TABS: ReadonlySet<SupplierOrderTab> = new Set([
  "todo",
  "forwarded",
  "accepted",
  "picking",
  "ready",
  "problem",
]);

/** The stages whose empty list is good news, with what shows up there. */
const EMPTY_DONE: Partial<Record<SupplierOrderTab, { title: string; description: string }>> = {
  accepted: {
    title: "Nenhuma etiqueta para imprimir",
    description: "Pedidos pagos chegam aqui já aceitos, com o prazo de envio.",
  },
  ready: {
    title: "Nenhum pedido esperando a coleta",
    description: "Ao imprimir a etiqueta, o pedido aparece aqui sozinho.",
  },
  problem: {
    title: "Nenhum pedido com problema",
    description: "Pedidos atrasados, bloqueados ou sem estoque aparecem aqui.",
  },
};

function EmptyOrders({ tab, searching }: { tab: SupplierOrderTab; searching: boolean }) {
  if (searching) {
    return (
      <EmptyState
        icon={MagniferIcon}
        title="Nenhum pedido com essa busca"
        description="Confira a busca e os filtros, ou procure em outra aba."
      />
    );
  }
  const done = EMPTY_DONE[tab];
  if (done !== undefined) {
    return <EmptyState icon={CheckCircleIcon} title={done.title} description={done.description} />;
  }
  return (
    <EmptyState
      icon={LayersIcon}
      title="Nenhum pedido nesta etapa"
      description="Pedidos aparecem aqui ao chegar nesta etapa."
    />
  );
}

/** Whether anything narrows the list besides the tab, so an empty list says to check it. */
function isFiltered(search: SupplierOrdersUrlSearch): boolean {
  return (search.query ?? "") !== "" || activeOrderFilterCount(search) > 0;
}

/** The orders picked for a batch accept; updates read the latest state, so quick clicks add up. */
function useSelection() {
  const [selected, setSelected] = useState<ReadonlyMap<string, SupplierOrderRow>>(new Map());
  return {
    selected,
    toggle: (row: SupplierOrderRow) => setSelected((previous) => toggled(previous, row)),
    toggleAll: (rows: readonly SupplierOrderRow[], checked: boolean) =>
      setSelected((previous) => withAll(previous, rows, checked)),
    clear: () => setSelected(new Map()),
  };
}

type BatchOutcome =
  | { kind: "accept"; report: BatchAcceptReport; orderNumbers: ReadonlyMap<string, string> }
  | {
      kind: "labels";
      batchId: string;
      rounds: readonly BatchLabelsReport[];
      parcels: ReadonlyMap<string, SupplierOrderRow>;
      orderNumbers: ReadonlyMap<string, string>;
    };

/** A batch print's outcome, keeping the rows sent so each round's picking list can read them. */
function labelsOutcome(
  report: BatchLabelsReport,
  orderNumbers: ReadonlyMap<string, string>,
  rows: readonly SupplierOrderRow[],
): BatchOutcome {
  const parcels = new Map(rows.map((row) => [row.id, row]));
  return { kind: "labels", batchId: crypto.randomUUID(), rounds: [report], parcels, orderNumbers };
}

/** What the last batch did, above the list until it is closed. */
function BatchOutcomeAlert({
  supplierId,
  outcome,
  onChange,
}: {
  supplierId: string;
  outcome: BatchOutcome | null;
  onChange: Dispatch<SetStateAction<BatchOutcome | null>>;
}) {
  const onDismiss = () => onChange(null);
  if (outcome === null) {
    return null;
  }
  if (outcome.kind === "labels") {
    return (
      <BatchLabelsResult
        key={outcome.batchId}
        supplierId={supplierId}
        rounds={outcome.rounds}
        parcels={outcome.parcels}
        orderNumbers={outcome.orderNumbers}
        onRenewed={(report) =>
          onChange((current) => {
            if (current?.kind !== "labels" || current.batchId !== outcome.batchId) {
              return current;
            }
            return { ...current, rounds: [...current.rounds, report] };
          })
        }
        onDismiss={onDismiss}
      />
    );
  }
  return (
    <BatchAcceptResult
      report={outcome.report}
      orderNumbers={outcome.orderNumbers}
      onDismiss={onDismiss}
    />
  );
}

/** What each row reads and does: the clock, the batch selection, the one-click step, the panel. */
function useQueueContext(input: {
  supplierId: string;
  tab: SupplierOrderTab;
  selection: ReturnType<typeof useSelection>;
  onOpen: (row: SupplierOrderRow) => void;
}): QueueRowContext {
  const now = useNow();
  const advance = useAdvanceShipment(input.supplierId);
  return {
    now,
    selectable: SELECTABLE_TABS.has(input.tab),
    selectedIds: new Set(input.selection.selected.keys()),
    pendingId: advance.isPending ? advance.variables.shipmentId : null,
    onToggle: input.selection.toggle,
    onToggleAll: input.selection.toggleAll,
    onAdvance: (row) => {
      if (row.action === null) {
        return;
      }
      advance.mutate({ shipmentId: row.id, status: row.action.status });
    },
    onOpen: input.onOpen,
  };
}

type SupplierOrdersInboxProps = {
  supplierId: string;
  search: SupplierOrdersUrlSearch;
  onSearchChange: (patch: Partial<SupplierOrdersUrlSearch>) => void;
  /** The page's actions, placed last in the filter row. */
  toolbarAction?: ReactNode;
};

/**
 * The supplier's Pedidos: the stages as a trail, the next step with the one green button, then a
 * deadline-first queue across every reseller, one action per row, batch label printing with a
 * per-order report, and the shipment panel for everything else.
 */
export function SupplierOrdersInbox({
  supplierId,
  search,
  onSearchChange,
  toolbarAction,
}: SupplierOrdersInboxProps) {
  const selection = useSelection();
  const [opened, setOpened] = useState<SupplierOrderRow | null>(null);
  const [outcome, setOutcome] = useState<BatchOutcome | null>(null);
  const context = useQueueContext({ supplierId, tab: search.tab, selection, onOpen: setOpened });
  const query = useSupplierOrdersPage(supplierId, search);
  const afterBatch = (next: BatchOutcome) => {
    selection.clear();
    setOutcome(next);
  };
  const labelsDone: LabelsDone = (report, orderNumbers, rows) =>
    afterBatch(labelsOutcome(report, orderNumbers, rows));
  const changeSearch = (patch: Partial<SupplierOrdersUrlSearch>) => {
    selection.clear();
    onSearchChange(patch);
  };
  return (
    <section className="space-y-4" aria-label="Pedidos">
      <OrderFilters
        supplierId={supplierId}
        search={search}
        onChange={changeSearch}
        action={toolbarAction}
        nextStep={
          <NextStepBar
            supplierId={supplierId}
            tab={search.tab}
            rows={query.data?.items}
            onLabelsDone={labelsDone}
          />
        }
      />
      <BatchOutcomeAlert supplierId={supplierId} outcome={outcome} onChange={setOutcome} />
      <OrdersBody
        query={query}
        tab={search.tab}
        searching={isFiltered(search)}
        context={context}
        onPageChange={(page) => changeSearch({ page })}
      />
      <BatchAcceptBar
        supplierId={supplierId}
        selected={[...selection.selected.values()]}
        onClear={selection.clear}
        onDone={(report, orderNumbers) => afterBatch({ kind: "accept", report, orderNumbers })}
        onLabelsDone={labelsDone}
      />
      <ShipmentPanelDialog
        supplierId={supplierId}
        opened={opened}
        onClose={() => setOpened(null)}
      />
    </section>
  );
}

function useSupplierOrdersPage(supplierId: string, search: SupplierOrdersUrlSearch) {
  // The old rows stay, dimmed, while a new tab, filter or page loads.
  return useQuery({
    ...supplierShipmentsQueryOptions({
      ...shipmentFiltersOf(supplierId, search),
      tab: search.tab,
      sort: search.sort,
      page: search.page,
    }),
    placeholderData: keepPreviousData,
  });
}

const SKELETON_ROWS = ["a", "b", "c", "d"];

/** The table in its own shape while it loads: the header, the order lines, the step and the button. */
function OrdersSkeleton() {
  return (
    <output
      aria-label="Carregando pedidos"
      className="surface-card block divide-y overflow-hidden rounded-3xl bg-card"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-6 px-6 py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <Skeleton className="h-3.5 w-14" />
        <Skeleton className="hidden h-3.5 w-24 md:block" />
      </div>
      {SKELETON_ROWS.map((key) => (
        <div
          key={key}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-6 px-6 py-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
        >
          <div className="space-y-2">
            <Skeleton className="h-4 w-56 max-w-full" />
            <Skeleton className="h-5 w-40 rounded-full" />
            <Skeleton className="h-3.5 w-36" />
            <Skeleton className="h-3.5 w-64 max-w-full" />
          </div>
          <div className="hidden space-y-2 md:block">
            <Skeleton className="h-6 w-24 rounded-full" />
            <Skeleton className="h-3.5 w-48 max-w-full" />
          </div>
          <Skeleton className="h-11 w-28 rounded-xl" />
        </div>
      ))}
    </output>
  );
}

function OrdersBody({
  query,
  tab,
  searching,
  context,
  onPageChange,
}: {
  query: UseQueryResult<SupplierOrdersPage>;
  tab: SupplierOrderTab;
  searching: boolean;
  context: QueueRowContext;
  onPageChange: (page: number) => void;
}) {
  if (query.isPending) {
    return <OrdersSkeleton />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (query.data.items.length === 0) {
    return (
      <div className="motion-rise">
        <EmptyOrders tab={tab} searching={searching} />
      </div>
    );
  }
  return (
    <div aria-busy={query.isFetching} className="space-y-4">
      {/* A new set of rows (tab, filter, page) enters again; the same rows refreshed stay still. */}
      <div
        key={query.data.items.map((row) => row.id).join()}
        className={cn(
          "motion-rise motion-table-rows transition-opacity motion-reduce:transition-none",
          query.isPlaceholderData && "opacity-60",
        )}
      >
        <OrderQueueTable rows={query.data.items} context={context} />
      </div>
      <PaginationBar
        page={query.data.page}
        totalPages={query.data.totalPages}
        total={query.data.total}
        onPageChange={onPageChange}
      />
    </div>
  );
}
