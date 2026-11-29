import type { AdminSupplierSearch } from "@sellbridge/shared/schemas";
import { AdminTabs, type AdminTab } from "@/components/admin-console";
import {
  SUPPLIER_SECTIONS,
  type SupplierSection,
} from "@/features/admin-suppliers/supplier-sections";

const SECTION_LABELS: Record<SupplierSection, string> = {
  geral: "Visão geral",
  produtos: "Produtos",
  revendedores: "Revendedores",
  avaliacoes: "Avaliações",
  advertencias: "Advertências",
  dados: "Dados",
};

/** Counts the page already holds; a section whose data is not loaded shows no count. */
export interface SupplierSectionCounts {
  revendedores?: number;
  advertencias?: number;
}

interface SupplierRecordTabsProps {
  supplierId: string;
  current: SupplierSection;
  search: AdminSupplierSearch;
  counts: SupplierSectionCounts;
}

function sectionTab(
  section: SupplierSection,
  { supplierId, search, counts }: Omit<SupplierRecordTabsProps, "current">,
): AdminTab {
  const count =
    section === "revendedores" || section === "advertencias" ? counts[section] : undefined;
  return {
    key: section,
    label: SECTION_LABELS[section],
    link: {
      to: "/admin/fornecedores/$supplierId",
      params: { supplierId },
      search: { ...search, secao: section },
    },
    ...(count === undefined ? {} : { count }),
  };
}

/** The record's sections under the title; each tab keeps the product list's search. */
export function SupplierRecordTabs(props: SupplierRecordTabsProps) {
  return (
    <AdminTabs
      label="Seções do fornecedor"
      current={props.current}
      tabs={SUPPLIER_SECTIONS.map((section) => sectionTab(section, props))}
    />
  );
}
