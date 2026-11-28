import type { ProductCsvError } from "@sellbridge/shared/product-csv";
import { createServerColumnHelper } from "@/components/data/data-table";

export interface ImportError extends ProductCsvError {
  readonly location: string;
}

const columnHelper = createServerColumnHelper<ImportError>();

/** The reason wraps: an unknown category lists the existing ones, which a table cell would cut. */
export const importErrorColumns = columnHelper.columns([
  columnHelper.accessor("location", { header: "Linha" }),
  columnHelper.accessor("reason", {
    header: "Motivo",
    cell: (information) => (
      <span className="block whitespace-normal [overflow-wrap:anywhere]">
        {information.getValue()}
      </span>
    ),
  }),
]);
