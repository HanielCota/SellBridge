import { parseCsvMoney } from "@sellbridge/shared/product-csv";
import type { CompletenessReport } from "@sellbridge/shared/supplier-panel-catalog-completeness";
import { Money } from "@/components/data/money";
import type { PanelFormValues } from "@/features/supplier-panel/catalog/draft-form";
import type { GridFormState } from "@/features/supplier-panel/catalog/grid/grid-form-state";
import { Missing, StatusNote, SubmitForReview, SummaryRow, type SubmitProps } from "../step-review";

const LIST_FORMAT = new Intl.ListFormat("pt-BR", { type: "conjunction" });

function countOf(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function totalStock(grid: GridFormState): number {
  return grid.combinations.reduce((sum, combination) => {
    const units = Number(combination.stock.trim());
    return Number.isInteger(units) && units > 0 ? sum + units : sum;
  }, 0);
}

/** "R$ 99,90" when every combination asks the same, "R$ 99,90 a R$ 119,90" otherwise. */
function PriceRange({ grid, onFix }: { grid: GridFormState; onFix: (field: string) => void }) {
  const prices = grid.combinations
    .map((combination) => parseCsvMoney(combination.suggestedPrice))
    .filter((cents) => cents !== null && cents > 0)
    .map((cents) => cents ?? 0);
  if (prices.length === 0) {
    return <Missing field="grid.combinations" onFix={onFix} />;
  }
  const lowest = Math.min(...prices);
  const highest = Math.max(...prices);
  if (lowest === highest) {
    return <Money cents={lowest} />;
  }
  return (
    <>
      <Money cents={lowest} /> a <Money cents={highest} />
    </>
  );
}

/**
 * The grid at a glance before publishing: "Publicar" puts every combination on sale at once,
 * and stays while a combination added later is still a draft.
 */
/** The grid's colours and sizes, each pointing to the options step while it is empty. */
function OptionRows({
  colors,
  sizes,
  onFix,
}: {
  colors: readonly string[];
  sizes: readonly string[];
  onFix: (field: string) => void;
}) {
  return (
    <>
      <SummaryRow label="Cores">
        {colors.length === 0 ? (
          <Missing field="grid.colors" onFix={onFix} />
        ) : (
          LIST_FORMAT.format(colors)
        )}
      </SummaryRow>
      <SummaryRow label="Tamanhos">
        {sizes.length === 0 ? (
          <Missing field="grid.sizes" onFix={onFix} />
        ) : (
          LIST_FORMAT.format(sizes)
        )}
      </SummaryRow>
    </>
  );
}

export function GridReviewStep({
  values,
  grid,
  modelCode,
  categoryName,
  status,
  hasDraftCombination,
  report,
  onFix,
  ...submit
}: Omit<SubmitProps, "blockingCount"> & {
  values: PanelFormValues;
  grid: GridFormState;
  /** The code the spreadsheet uses for this grid; null until the first save. */
  modelCode: string | null;
  categoryName: string | null;
  status: "approved" | "draft";
  hasDraftCombination: boolean;
  report: CompletenessReport;
  /** Opens the step of a missing value. */
  onFix: (field: string) => void;
}) {
  const colors = grid.colors.map((color) => color.name);
  const sizes = grid.sizes.map((size) => size.name);
  return (
    <div className="grid gap-6">
      <dl className="motion-list divide-y divide-border">
        <SummaryRow label="Categoria">
          {categoryName ?? <Missing field="categoryId" onFix={onFix} />}
        </SummaryRow>
        <SummaryRow label="Título">
          {values.title === "" ? <Missing field="title" onFix={onFix} /> : values.title}
        </SummaryRow>
        <SummaryRow label="Código do modelo (na planilha)">
          {modelCode ?? "Criado ao salvar"}
        </SummaryRow>
        <OptionRows colors={colors} sizes={sizes} onFix={onFix} />
        <SummaryRow label="Combinações">
          {countOf(grid.combinations.length, "combinação", "combinações")}
        </SummaryRow>
        <SummaryRow label="Estoque">{countOf(totalStock(grid), "unidade", "unidades")}</SummaryRow>
        <SummaryRow label="Preço sugerido">
          <PriceRange grid={grid} onFix={onFix} />
        </SummaryRow>
        <SummaryRow label="Fotos">
          {values.imageUrls.length === 0 ? (
            <Missing field="imageUrls" onFix={onFix} />
          ) : (
            values.imageUrls.length
          )}
        </SummaryRow>
      </dl>
      <StatusNote status={status} />
      {hasDraftCombination ? (
        <SubmitForReview {...submit} blockingCount={report.blocking.length} />
      ) : null}
    </div>
  );
}
