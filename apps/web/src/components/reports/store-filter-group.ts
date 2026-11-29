import type { FilterGroupSpec } from "@/components/data/list-toolbar";

/** The "Todas as lojas" choice of the store filter: no `store` in the address. */
export const ALL_STORES = "all";

/** The store filter of a "Filtros" panel, "Todas as lojas" first. */
export function storeFilterGroup(
  store: string | undefined,
  stores: readonly { id: string; name: string }[],
): FilterGroupSpec {
  return {
    key: "store",
    label: "Loja",
    options: [
      { value: ALL_STORES, label: "Todas as lojas" },
      ...stores.map((option) => ({ value: option.id, label: option.name })),
    ],
    value: store ?? ALL_STORES,
    defaultValue: ALL_STORES,
  };
}

/** The store to apply from the panel's choice; "Todas as lojas" clears it. */
export function chosenStore(value: string | undefined): string | undefined {
  if (value === undefined || value === ALL_STORES) {
    return undefined;
  }
  return value;
}
