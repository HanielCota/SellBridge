import { resolvePeriod } from "@sellbridge/shared/period-range";
import { MARKETPLACES, OPERATION_PERIODS } from "@sellbridge/shared/schemas";
import {
  SUPPLIER_LABEL_STATE_LABELS,
  SUPPLIER_LABEL_STATES,
} from "@sellbridge/shared/supplier-order-labels";
import {
  SUPPLIER_ORDER_SORTS,
  SUPPLIER_PAYMENT_FILTERS,
  type SupplierOrderSort,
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
import { FilterTabs } from "@/components/data/filter-tabs";
import { ListToolbar } from "@/components/data/list-toolbar";
import { SearchInput } from "@/components/data/search-input";
import { PeriodFilters, SEGMENT_LABELS } from "@/components/reports/period-filters";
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
import {
  ActiveFilterChips,
  type ActiveFilterChip,
  FilterMenu,
  type FilterMenuOption,
} from "./order-filter-menu";

/** A menu's "no filter" choice; it maps back to undefined in the address. */
const ALL = "all";

type ChangeSearch = (patch: Partial<SupplierOrdersUrlSearch>) => void;
type MenuKey = "channel" | "reseller" | "store" | "label" | "payment";

interface MenuSpec {
  key: MenuKey;
  label: string;
  options: readonly FilterMenuOption[];
  /** Undefined when the menu does not filter. */
  value: string | undefined;
}

type StoreList = readonly { id: string; name: string; resellerId: string }[];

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
const SORT_LABELS: Record<SupplierOrderSort, string> = {
  deadline: "Prazo mais próximo",
  recent: "Mais recentes",
};
const SORT_OPTIONS = SUPPLIER_ORDER_SORTS.map((sort) => ({
  value: sort,
  label: SORT_LABELS[sort],
}));

/** One of `options`, or undefined for "all" and anything unknown. */
function pickedOf<TValue extends string>(
  options: readonly TValue[],
  value: string,
): TValue | undefined {
  return options.find((option) => option === value);
}

/** A free id (reseller, store), or undefined for "all". */
function idOf(value: string): string | undefined {
  if (value === ALL) {
    return undefined;
  }
  return value;
}

/** The address change for one menu's pick; a store not of the chosen reseller is dropped. */
function patchFor(
  key: MenuKey,
  value: string,
  context: { search: SupplierOrdersUrlSearch; stores: StoreList },
): Partial<SupplierOrdersUrlSearch> {
  if (key === "reseller") {
    const reseller = idOf(value);
    return {
      reseller,
      store: storeAfterResellerChange(context.stores, context.search.store, reseller),
      page: 1,
    };
  }
  if (key === "store") {
    return { store: idOf(value), page: 1 };
  }
  if (key === "channel") {
    return { channel: pickedOf(MARKETPLACES, value), page: 1 };
  }
  if (key === "label") {
    return { label: pickedOf(SUPPLIER_LABEL_STATES, value), page: 1 };
  }
  return { payment: pickedOf(SUPPLIER_PAYMENT_FILTERS, value), page: 1 };
}

function withEvery(everyLabel: string, options: readonly FilterMenuOption[]) {
  return [{ value: ALL, label: everyLabel }, ...options];
}

/** The five menus beside the period, in the order a supplier narrows a sale down. */
function useMenuSpecs(supplierId: string, search: SupplierOrdersUrlSearch) {
  const resellers = useQuery(supplierResellersQueryOptions(supplierId));
  const stores = useQuery(supplierResellerStoresQueryOptions(supplierId));
  const allStores = stores.data ?? [];
  const specs: MenuSpec[] = [
    {
      key: "channel",
      label: "Canal",
      options: withEvery("Todos", CHANNEL_OPTIONS),
      value: search.channel,
    },
    {
      key: "reseller",
      label: "Revendedor",
      options: withEvery(
        "Todos",
        (resellers.data ?? []).map((reseller) => ({ value: reseller.id, label: reseller.name })),
      ),
      value: search.reseller,
    },
    {
      key: "store",
      label: "Loja",
      options: withEvery(
        "Todas",
        storesOfReseller(allStores, search.reseller).map((store) => ({
          value: store.id,
          label: store.name,
        })),
      ),
      value: search.store,
    },
    {
      key: "label",
      label: "Etiqueta",
      options: withEvery("Todas", LABEL_OPTIONS),
      value: search.label,
    },
    {
      key: "payment",
      label: "Pagamento",
      options: withEvery("Todos", PAYMENT_OPTIONS),
      value: search.payment,
    },
  ];
  return { specs, allStores };
}

/** The sale date: a custom range opens on the last 30 days; "Tudo" has no dates of its own. */
function ShipmentPeriodFilters({
  search,
  onChange,
}: {
  search: SupplierOrdersUrlSearch;
  onChange: ChangeSearch;
}) {
  const now = useNow();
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
 * The stages as tabs always on screen, each with how many orders it holds under the filters.
 * "Aceitar" leaves the row while it is empty, so an empty step never asks for a click.
 */
function StageTabs({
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
  const shown = SUPPLIER_ORDER_TABS.filter(
    (stage) => stage !== "forwarded" || search.tab === stage || counts.data?.[stage] !== 0,
  );
  return (
    <FilterTabs<SupplierOrderTab>
      legend="Etapa"
      tabs={shown.map((stage) => ({
        value: stage,
        label: SUPPLIER_ORDER_TAB_LABELS[stage],
        count: counts.data?.[stage],
      }))}
      value={search.tab}
      onChange={(tab) => onChange({ tab, page: 1 })}
    />
  );
}

/** The list's order: a choice on queue tabs, a plain sentence on the history ones. */
function SortChoice({
  search,
  onChange,
}: {
  search: SupplierOrdersUrlSearch;
  onChange: ChangeSearch;
}) {
  if (isQueueTab(search.tab)) {
    return (
      <FilterMenu
        label="Ordenar"
        options={SORT_OPTIONS}
        value={search.sort}
        defaultValue={search.sort}
        onChange={(picked) => {
          const sort = pickedOf(SUPPLIER_ORDER_SORTS, picked);
          if (sort === undefined) return;
          onChange({ sort, page: 1 });
        }}
      />
    );
  }
  return <p className="text-footnote text-muted-foreground">Mais recentes primeiro.</p>;
}

/** The period and the menus that filter, as chips that each undo their own filter. */
function activeChips(input: {
  search: SupplierOrdersUrlSearch;
  specs: readonly MenuSpec[];
  stores: StoreList;
  onChange: ChangeSearch;
}): ActiveFilterChip[] {
  const { search, specs, stores, onChange } = input;
  const chips: ActiveFilterChip[] = [];
  if (search.period !== "all") {
    const label = search.period === "custom" ? "datas escolhidas" : SEGMENT_LABELS[search.period];
    chips.push({
      key: "period",
      text: `Período: ${label}`,
      onRemove: () => onChange({ period: "all", from: undefined, to: undefined, page: 1 }),
    });
  }
  for (const spec of specs) {
    if (spec.value === undefined) continue;
    const option = spec.options.find((candidate) => candidate.value === spec.value);
    chips.push({
      key: spec.key,
      text: `${spec.label}: ${option?.label ?? "escolhido"}`,
      onRemove: () => onChange(patchFor(spec.key, ALL, { search, stores })),
    });
  }
  return chips;
}

const CLEARED_FILTERS: Partial<SupplierOrdersUrlSearch> = {
  period: "all",
  from: undefined,
  to: undefined,
  channel: undefined,
  reseller: undefined,
  store: undefined,
  label: undefined,
  payment: undefined,
  page: 1,
};

/**
 * The bar above the orders: the search and the page's actions; the stages as tabs; each filter
 * as its own button that filters on the pick; then the filters on, each with its ✕.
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
  /** The page's actions ("Baixar", "Conferir com leitor"), last in the search row. */
  action?: ReactNode;
}) {
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (query) => onChange({ query, page: 1 }),
  });
  const { specs, allStores } = useMenuSpecs(supplierId, search);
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
      />
      <StageTabs supplierId={supplierId} search={search} onChange={onChange} />
      {/* One sliding row on a phone, so the filters never push the orders five rows down. */}
      <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0 [&>*]:shrink-0">
        <ShipmentPeriodFilters search={search} onChange={onChange} />
        {specs.map((spec) => (
          <FilterMenu
            key={spec.key}
            label={spec.label}
            options={spec.options}
            value={spec.value ?? ALL}
            defaultValue={ALL}
            onChange={(picked) =>
              onChange(patchFor(spec.key, picked, { search, stores: allStores }))
            }
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ActiveFilterChips
          chips={activeChips({ search, specs, stores: allStores, onChange })}
          onClearAll={() => onChange(CLEARED_FILTERS)}
        />
        <div className="ms-auto">
          <SortChoice search={search} onChange={onChange} />
        </div>
      </div>
    </div>
  );
}
