import { resolvePeriod } from "@sellbridge/shared/period-range";
import { MARKETPLACES, OPERATION_PERIODS } from "@sellbridge/shared/schemas";
import {
  SUPPLIER_LABEL_STATE_LABELS,
  SUPPLIER_LABEL_STATES,
} from "@sellbridge/shared/supplier-order-labels";
import {
  SUPPLIER_PAYMENT_FILTERS,
  type SupplierOrdersUrlSearch,
  type SupplierPaymentFilter,
} from "@sellbridge/shared/supplier-panel-orders-schema";
import {
  isQueueTab,
  SUPPLIER_ORDER_TAB_LABELS,
  SUPPLIER_ORDER_TABS,
  type SupplierOrderTab,
} from "@sellbridge/shared/supplier-panel-orders-tabs";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
  FilterPanel,
  ListToolbar,
  type FilterGroupSpec,
  type FilterSelection,
  type ToolbarOption,
} from "@/components/data/list-toolbar";
import { SearchInput } from "@/components/data/search-input";
import { PeriodFilters } from "@/components/reports/period-filters";
import { CHANNEL_LABELS } from "@/features/supplier-panel/orders/channel-labels";
import {
  shipmentFiltersOf,
  supplierResellersQueryOptions,
  supplierResellerStoresQueryOptions,
  supplierShipmentCountsQueryOptions,
} from "@/features/supplier-panel/orders/orders.queries";
import {
  storeAfterResellerChange,
  storesOfReseller,
} from "@/features/supplier-panel/orders/reseller-stores";
import { useNow } from "@/hooks/use-now";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";

/** The filter panel's "no filter" choice; it maps back to undefined in the address. */
const ALL = "all";
const DEFAULT_TAB: SupplierOrderTab = "todo";

type ChangeSearch = (patch: Partial<SupplierOrdersUrlSearch>) => void;

/** Said above the list, so the order of the rows is never a guess. */
function sortDescription(tab: SupplierOrderTab): string {
  if (isQueueTab(tab)) {
    return "Atrasados primeiro, depois o prazo mais próximo.";
  }
  return "Mais recentes primeiro.";
}

const CHANNEL_OPTIONS = MARKETPLACES.map((channel) => ({
  value: channel,
  label: CHANNEL_LABELS[channel],
}));
const LABEL_OPTIONS = SUPPLIER_LABEL_STATES.map((state) => ({
  value: state,
  label: SUPPLIER_LABEL_STATE_LABELS[state],
}));
const PAYMENT_FILTER_LABELS: Record<SupplierPaymentFilter, string> = {
  paid: "Pagos pelo revendedor",
  unpaid: "Ainda não pagos",
};
const PAYMENT_OPTIONS = SUPPLIER_PAYMENT_FILTERS.map((payment) => ({
  value: payment,
  label: PAYMENT_FILTER_LABELS[payment],
}));

/** A single-choice group with "Todos…" first; the URL's undefined is the "all" option. */
function groupWithAll(input: {
  key: string;
  label: string;
  everyLabel: string;
  options: readonly ToolbarOption[];
  value: string | undefined;
}): FilterGroupSpec {
  return {
    key: input.key,
    label: input.label,
    options: [{ value: ALL, label: input.everyLabel }, ...input.options],
    value: input.value ?? ALL,
    defaultValue: ALL,
  };
}

/** One of `options`, or undefined for "all" and anything unknown. */
function pickedOf<TValue extends string>(
  options: readonly TValue[],
  value: string | undefined,
): TValue | undefined {
  return options.find((option) => option === value);
}

/** A free id (reseller, store), or undefined for "all". */
function idOf(value: string | undefined): string | undefined {
  if (value === undefined || value === ALL) {
    return undefined;
  }
  return value;
}

/** The stage group: each stage with how many orders it holds, filters applied ("Aceitar · 3"). */
function stageGroup(
  tab: SupplierOrderTab,
  counts: Partial<Record<SupplierOrderTab, number>> | undefined,
): FilterGroupSpec {
  return {
    key: "tab",
    label: "Etapa",
    options: SUPPLIER_ORDER_TABS.map((stage) => {
      const count = counts?.[stage];
      const label = SUPPLIER_ORDER_TAB_LABELS[stage];
      return { value: stage, label: count === undefined ? label : `${label} · ${count}` };
    }),
    value: tab,
    defaultValue: DEFAULT_TAB,
  };
}

/** Reseller and store groups; the store list keeps to the chosen reseller's stores. */
function useResellerGroups(supplierId: string, search: SupplierOrdersUrlSearch) {
  const resellers = useQuery(supplierResellersQueryOptions(supplierId));
  const stores = useQuery(supplierResellerStoresQueryOptions(supplierId));
  const allStores = stores.data ?? [];
  const resellerGroup = groupWithAll({
    key: "reseller",
    label: "Revendedor",
    everyLabel: "Todos os revendedores",
    options: (resellers.data ?? []).map((reseller) => ({
      value: reseller.id,
      label: reseller.name,
    })),
    value: search.reseller,
  });
  const storeGroup = groupWithAll({
    key: "store",
    label: "Loja",
    everyLabel: "Todas as lojas",
    options: storesOfReseller(allStores, search.reseller).map((store) => ({
      value: store.id,
      label: store.name,
    })),
    value: search.store,
  });
  return { allStores, groups: [resellerGroup, storeGroup] };
}

function otherGroups(search: SupplierOrdersUrlSearch): FilterGroupSpec[] {
  return [
    groupWithAll({
      key: "channel",
      label: "Canal",
      everyLabel: "Todos os canais",
      options: CHANNEL_OPTIONS,
      value: search.channel,
    }),
    groupWithAll({
      key: "label",
      label: "Etiqueta",
      everyLabel: "Todas as etiquetas",
      options: LABEL_OPTIONS,
      value: search.label,
    }),
    groupWithAll({
      key: "payment",
      label: "Pagamento",
      everyLabel: "Todos os pagamentos",
      options: PAYMENT_OPTIONS,
      value: search.payment,
    }),
  ];
}

/** The panel's choices as one address change; a store not of the chosen reseller is dropped. */
function patchOf(
  { groups }: FilterSelection,
  allStores: readonly { id: string; resellerId: string }[],
): Partial<SupplierOrdersUrlSearch> {
  const reseller = idOf(groups.reseller);
  return {
    tab: pickedOf(SUPPLIER_ORDER_TABS, groups.tab) ?? DEFAULT_TAB,
    reseller,
    store: storeAfterResellerChange(allStores, idOf(groups.store), reseller),
    channel: pickedOf(MARKETPLACES, groups.channel),
    label: pickedOf(SUPPLIER_LABEL_STATES, groups.label),
    payment: pickedOf(SUPPLIER_PAYMENT_FILTERS, groups.payment),
    page: 1,
  };
}

/** "Filtros": stage, reseller, store, channel, label and payment, applied together. */
function OrderFilterPanel({
  supplierId,
  search,
  onChange,
}: {
  supplierId: string;
  search: SupplierOrdersUrlSearch;
  onChange: ChangeSearch;
}) {
  const counts = useQuery(
    supplierShipmentCountsQueryOptions(shipmentFiltersOf(supplierId, search)),
  );
  const resellerGroups = useResellerGroups(supplierId, search);
  return (
    <FilterPanel
      groups={[
        stageGroup(search.tab, counts.data),
        ...resellerGroups.groups,
        ...otherGroups(search),
      ]}
      onApply={(selection) => onChange(patchOf(selection, resellerGroups.allStores))}
    />
  );
}

/** The sale date: the one control kept on screen, since a custom range needs its calendar. */
function ShipmentPeriodFilters({
  search,
  onChange,
}: {
  search: SupplierOrdersUrlSearch;
  onChange: ChangeSearch;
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
      onChange={(patch) => onChange({ ...patch, page: 1 })}
    />
  );
}

/**
 * One row: the search, the sale period, "Filtros" and the page's actions; then how the list is
 * sorted.
 */
export function OrderFilters({
  supplierId,
  search,
  onChange,
  action,
}: {
  supplierId: string;
  search: SupplierOrdersUrlSearch;
  onChange: ChangeSearch;
  /** The page's actions ("Baixar", "Conferir com leitor"), last in the row. */
  action?: ReactNode;
}) {
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (query) => onChange({ query, page: 1 }),
  });
  return (
    <div className="flex flex-col gap-3">
      <ListToolbar
        action={action}
        search={
          <SearchInput
            label="Buscar por pedido, rastreio, comprador, loja ou código"
            placeholder="Pedido, rastreio, comprador, loja ou código"
            value={term}
            onValueChange={setTerm}
            className="w-full"
          />
        }
      >
        <ShipmentPeriodFilters search={search} onChange={onChange} />
        <OrderFilterPanel supplierId={supplierId} search={search} onChange={onChange} />
      </ListToolbar>
      <p className="text-footnote text-muted-foreground">{sortDescription(search.tab)}</p>
    </div>
  );
}
