import { CheckmarkCircle02Icon, PackageIcon, Store01Icon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icons/icon";
import { stateSchema } from "@sellbridge/shared/brazilian-states";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { SearchInput } from "@/components/data/search-input";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { ReputationSummary } from "@/components/suppliers/reputation";
import { SupplierLogo } from "@/components/suppliers/supplier-logo";
import { ALL_STATES, SupplierStateSelect } from "@/components/suppliers/supplier-state-select";
import { Skeleton } from "@/components/ui/skeleton";
import type { listSuppliers } from "@/features/suppliers/suppliers.functions";
import { suppliersQueryOptions } from "@/features/suppliers/suppliers.queries";
import { onlySupplierToPreselect } from "@/features/onboarding/supplier-step";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { countLabel } from "@/lib/count-label";

export type PickableSupplier = Awaited<ReturnType<typeof listSuppliers>>["suppliers"][number];

const SEARCH_DELAY_MILLISECONDS = 300;
const OPTION_GRID = "grid min-w-0 grid-cols-1 gap-3 @min-[32rem]:grid-cols-2";
const ONBOARDING_GRID = "@min-[48rem]:grid-cols-3";

function useSupplierOptions(query: string, state: string) {
  const parsedState = stateSchema.safeParse(state);
  return useQuery({
    ...suppliersQueryOptions({
      query: query.length > 0 ? query : undefined,
      state: parsedState.success ? parsedState.data : undefined,
      sort: "reputation",
    }),
    placeholderData: keepPreviousData,
  });
}

/**
 * Picks one supplier from anywhere in Brazil: search by name, niche or product, narrow by state,
 * and choose a card. The cards are radio buttons, so arrows and space work as in any choice list.
 */
export function SupplierPicker({
  value,
  onChange,
  onboarding = false,
}: {
  value: string | null;
  onChange: (supplier: PickableSupplier) => void;
  onboarding?: boolean;
}) {
  const [term, setTerm] = useState("");
  const [state, setState] = useState(ALL_STATES);
  const searchedTerm = useDebouncedValue(term.trim(), SEARCH_DELAY_MILLISECONDS);
  const query = useSupplierOptions(searchedTerm, state);
  const shown = query.data?.suppliers ?? [];
  const isFiltered = term.trim().length > 0 || state !== ALL_STATES;
  // Right after a search is cleared, the list still holds that search's results until the
  // debounced query lands, so it only counts as the full list once both agree.
  const listsEverySupplier = !isFiltered && searchedTerm.length === 0 && !query.isPlaceholderData;
  return (
    <div className="@container grid min-w-0 grid-cols-1 gap-4">
      <div className="flex flex-col gap-3 sm:flex-row">
        <SearchInput
          label="Buscar fornecedor por nome, nicho ou produto"
          placeholder="Nome, nicho ou produto"
          className="flex-1"
          value={term}
          onValueChange={setTerm}
        />
        {onboarding ? null : (
          <SupplierStateSelect value={state} onChange={setState} className="sm:w-56" />
        )}
      </div>
      <SupplierOptions
        query={query}
        suppliers={shown}
        value={value}
        onChange={onChange}
        isFiltered={isFiltered}
        listsEverySupplier={listsEverySupplier}
        onboarding={onboarding}
      />
    </div>
  );
}

function emptySuppliersDescription(isFiltered: boolean, onboarding: boolean): string {
  if (!isFiltered) return "Ainda não há fornecedores ativos.";
  if (onboarding) return "Tente outro nome, nicho ou produto.";
  return "Tente outro nome, nicho ou estado.";
}

function SupplierOptions({
  query,
  suppliers,
  value,
  onChange,
  isFiltered,
  listsEverySupplier,
  onboarding,
}: {
  query: ReturnType<typeof useSupplierOptions>;
  suppliers: readonly PickableSupplier[];
  value: string | null;
  onChange: (supplier: PickableSupplier) => void;
  isFiltered: boolean;
  listsEverySupplier: boolean;
  onboarding: boolean;
}) {
  const name = useId();
  const onlySupplier = onboarding
    ? onlySupplierToPreselect(suppliers, value, !listsEverySupplier)
    : null;
  useEffect(() => {
    if (onlySupplier !== null) onChange(onlySupplier);
  }, [onlySupplier, onChange]);
  const grid = onboarding
    ? cn(OPTION_GRID, ONBOARDING_GRID)
    : "grid grid-cols-1 gap-3 sm:grid-cols-2";
  if (query.isPending) {
    return <SupplierOptionsSkeleton grid={grid} />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (suppliers.length === 0) {
    return (
      <EmptyState
        icon={Store01Icon}
        title={isFiltered ? "Nenhum fornecedor com esses filtros" : "Nenhum fornecedor ainda"}
        description={emptySuppliersDescription(isFiltered, onboarding)}
      />
    );
  }
  return (
    <div role="radiogroup" aria-label="Fornecedores" aria-busy={query.isFetching} className={grid}>
      {suppliers.map((supplier) => (
        <SupplierOption
          key={supplier.id}
          name={name}
          supplier={supplier}
          checked={supplier.id === value}
          onChange={onChange}
        />
      ))}
    </div>
  );
}

function SupplierOption({
  name,
  supplier,
  checked,
  onChange,
}: {
  name: string;
  supplier: PickableSupplier;
  checked: boolean;
  onChange: (supplier: PickableSupplier) => void;
}) {
  return (
    <label
      className={cn(
        "surface-card relative flex cursor-pointer flex-col gap-3 rounded-3xl bg-card p-4 transition-[box-shadow,transform] duration-150 ease-out active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100",
        "has-[input:focus-visible]:ring-4 has-[input:focus-visible]:ring-ring/30",
        checked ? "ring-2 ring-brand" : "hover:ring-1 hover:ring-border",
      )}
    >
      <input
        type="radio"
        name={name}
        value={supplier.id}
        checked={checked}
        onChange={() => onChange(supplier)}
        className="sr-only"
      />
      <span className="flex items-start gap-3">
        <SupplierLogo name={supplier.name} logoUrl={supplier.logoUrl} />
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="block truncate text-sm font-semibold">{supplier.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {supplier.niche} · {supplier.city} - {supplier.state}
          </span>
        </span>
        <Icon
          icon={CheckmarkCircle02Icon}
          weight="tinted"
          aria-hidden="true"
          className={cn(
            "size-5 shrink-0 text-brand-text transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none",
            checked ? "scale-100 opacity-100" : "scale-75 opacity-0",
          )}
        />
      </span>
      {/* Pinned to the bottom so reputation and product count line up across a row. */}
      <span className="mt-auto flex flex-col gap-3">
        <ReputationSummary reputation={supplier.reputation} />
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Icon icon={PackageIcon} className="size-3.5" aria-hidden="true" />
          {countLabel(supplier.productCount, "produto", "produtos")}
        </span>
      </span>
    </label>
  );
}

function SupplierOptionsSkeleton({ grid }: { grid: string }) {
  return (
    <output className={grid} aria-busy="true" aria-label="Carregando fornecedores">
      {Array.from({ length: 4 }, (_, index) => (
        <Skeleton key={index} className="h-40 rounded-3xl" />
      ))}
    </output>
  );
}
