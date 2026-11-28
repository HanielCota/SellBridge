/**
 * Cell problems the column's format does not explain by itself. product-csv writes them as
 * "<label>: <problem>. <how to fix>"; the supplier panel shows the problem and the fix apart.
 */

export const EXCEL_ERROR_PROBLEM = "A fórmula desta célula deu erro no Excel";

export const EXCEL_SCIENTIFIC_PROBLEM = "O Excel trocou o código por um número abreviado";

export const PAGE_LINK_PROBLEM = "Link de uma página em vez do link da foto";

export const WEIGHT_IN_KILOGRAMS_PROBLEM = "O peso parece estar em quilos";

export const CELL_PROBLEMS: readonly string[] = [
  EXCEL_ERROR_PROBLEM,
  EXCEL_SCIENTIFIC_PROBLEM,
  PAGE_LINK_PROBLEM,
  WEIGHT_IN_KILOGRAMS_PROBLEM,
];

export function cellProblemReason(label: string, problem: string, howToFix: string): string {
  return `${label}: ${problem}. ${howToFix}`;
}

/** The problem and the fix of a reason detail, or null when it is not one of `CELL_PROBLEMS`. */
export function splitCellProblem(detail: string): { problem: string; howToFix: string } | null {
  const problem = CELL_PROBLEMS.find((known) => detail.startsWith(`${known}. `));
  if (problem === undefined) {
    return null;
  }
  return { problem, howToFix: detail.slice(problem.length + 2) };
}
