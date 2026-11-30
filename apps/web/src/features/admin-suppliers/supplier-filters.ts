import {
  SUPPLIER_PANEL_FILTERS,
  SUPPLIER_RECEIVING_FILTERS,
  SUPPLIER_SITUATION_FILTERS,
  type AdminSupplierListSearch,
  type SupplierPanelFilter,
  type SupplierReceivingFilter,
  type SupplierSituationFilter,
} from "@sellbridge/shared/schemas";
import type { FilterGroupSpec, FilterSelection } from "@/components/data/list-toolbar";

/** The option that keeps everyone; it never reaches the address. */
const ALL = "todos";

const SITUATION_LABELS: Record<SupplierSituationFilter, string> = {
  ativo: "Ativo",
  desativado: "Desativado",
  "em-analise": "Em análise",
  recusado: "Recusado",
};

const RECEIVING_LABELS: Record<SupplierReceivingFilter, string> = {
  aprovada: "Conta aprovada",
  "sem-conta": "Sem conta",
};

const PANEL_LABELS: Record<SupplierPanelFilter, string> = {
  has: "Com painel",
  none: "Sem painel",
};

export interface SupplierFilterOptions {
  niches: readonly string[];
  states: readonly string[];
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

function listed(values: readonly string[] | undefined) {
  return (values ?? []).map((value) => ({ value, label: value }));
}

/** "Filtros" of the supplier list: the same three columns of the table, then state and niche. */
export function supplierFilterGroups(
  search: AdminSupplierListSearch,
  options: SupplierFilterOptions | undefined,
): FilterGroupSpec[] {
  return [
    group({
      key: "situacao",
      label: "Situação",
      allLabel: "Todas",
      options: SUPPLIER_SITUATION_FILTERS.map((value) => ({
        value,
        label: SITUATION_LABELS[value],
      })),
      value: search.situacao,
    }),
    group({
      key: "recebimento",
      label: "Recebimento",
      allLabel: "Todos",
      options: SUPPLIER_RECEIVING_FILTERS.map((value) => ({
        value,
        label: RECEIVING_LABELS[value],
      })),
      value: search.recebimento,
    }),
    group({
      key: "panel",
      label: "Acesso ao painel",
      allLabel: "Todos",
      options: SUPPLIER_PANEL_FILTERS.map((value) => ({ value, label: PANEL_LABELS[value] })),
      value: search.panel,
    }),
    group({
      key: "uf",
      label: "Estado",
      allLabel: "Todos os estados",
      options: listed(options?.states),
      value: search.uf,
    }),
    group({
      key: "nicho",
      label: "Nicho",
      allLabel: "Todos os nichos",
      options: listed(options?.niches),
      value: search.nicho,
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

/** The address change for what "Filtros" applied; back to the first page. */
export function supplierFilterPatch(
  groups: FilterSelection["groups"],
): Pick<AdminSupplierListSearch, "situacao" | "recebimento" | "panel" | "uf" | "nicho" | "page"> {
  return {
    situacao: pick(SUPPLIER_SITUATION_FILTERS, groups.situacao),
    recebimento: pick(SUPPLIER_RECEIVING_FILTERS, groups.recebimento),
    panel: pick(SUPPLIER_PANEL_FILTERS, groups.panel),
    uf: chosen(groups.uf),
    nicho: chosen(groups.nicho),
    page: 1,
  };
}
