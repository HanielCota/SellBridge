import {
  ADMIN_PRODUCT_SITUATIONS,
  ADMIN_PRODUCT_STOCK_FILTERS,
  type AdminProductSituation,
  type AdminProductStockFilter,
} from "@sellbridge/shared/seller-catalog-schemas";
import type { FilterGroupSpec, FilterSelection } from "@/components/data/list-toolbar";

/** The option that keeps everyone; it never reaches the address. */
const ALL = "todos";

const SITUATION_LABELS: Record<AdminProductSituation, string> = {
  aprovado: "Aprovado ou pronto para publicar",
  "em-analise": "Em análise",
  rascunho: "Rascunho",
  arquivado: "Arquivado",
  reprovado: "Reprovado ou bloqueado",
};

const STOCK_LABELS: Record<AdminProductStockFilter, string> = {
  com: "Com estoque",
  sem: "Sem estoque",
};

export interface AdminProductFilterOptions {
  suppliers: readonly { id: string; name: string }[];
  categories: readonly { id: string; name: string }[];
}

export interface AdminProductFilterValues {
  situacao?: AdminProductSituation | undefined;
  estoque?: AdminProductStockFilter | undefined;
  categoria?: string | undefined;
  fornecedor?: string | undefined;
}

function group(input: {
  key: string;
  label: string;
  allLabel: string;
  options: readonly { value: string; label: string }[];
  value: string | undefined;
}): FilterGroupSpec {
  return {
    key: input.key,
    label: input.label,
    options: [{ value: ALL, label: input.allLabel }, ...input.options],
    value: input.value ?? ALL,
    defaultValue: ALL,
  };
}

function named(items: readonly { id: string; name: string }[] | undefined) {
  return (items ?? []).map((item) => ({ value: item.id, label: item.name }));
}

/** "Filtros" of the product list: its situation and stock, the category and the supplier. */
export function adminProductFilterGroups(
  search: AdminProductFilterValues,
  options: AdminProductFilterOptions | undefined,
): FilterGroupSpec[] {
  return [
    group({
      key: "situacao",
      label: "Situação",
      allLabel: "Todas",
      options: ADMIN_PRODUCT_SITUATIONS.map((value) => ({
        value,
        label: SITUATION_LABELS[value],
      })),
      value: search.situacao,
    }),
    group({
      key: "estoque",
      label: "Estoque",
      allLabel: "Todos",
      options: ADMIN_PRODUCT_STOCK_FILTERS.map((value) => ({ value, label: STOCK_LABELS[value] })),
      value: search.estoque,
    }),
    group({
      key: "categoria",
      label: "Categoria",
      allLabel: "Todas as categorias",
      options: named(options?.categories),
      value: search.categoria,
    }),
    group({
      key: "fornecedor",
      label: "Fornecedor",
      allLabel: "Todos os fornecedores",
      options: named(options?.suppliers),
      value: search.fornecedor,
    }),
  ];
}

function pick<Value extends string>(
  allowed: readonly Value[],
  value: string | undefined,
): Value | undefined {
  return allowed.find((option) => option === value);
}

function chosen(value: string | undefined): string | undefined {
  return value === undefined || value === ALL ? undefined : value;
}

/** The address change for what "Filtros" applied. */
export function adminProductFilterPatch(
  groups: FilterSelection["groups"],
): AdminProductFilterValues {
  return {
    situacao: pick(ADMIN_PRODUCT_SITUATIONS, groups.situacao),
    estoque: pick(ADMIN_PRODUCT_STOCK_FILTERS, groups.estoque),
    categoria: chosen(groups.categoria),
    fornecedor: chosen(groups.fornecedor),
  };
}
