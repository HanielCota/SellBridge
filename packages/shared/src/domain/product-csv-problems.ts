/**
 * Cell problems the column's format does not explain by itself. product-csv writes them as
 * "<label>: <problem>. <how to fix>" (or with ` (recebido: "<value>")` after the problem); the
 * supplier panel shows the problem and the fix apart.
 */

export const EXCEL_ERROR_PROBLEM = "A fórmula desta célula deu erro no Excel";

export const EXCEL_SCIENTIFIC_PROBLEM = "O Excel trocou o código por um número abreviado";

export const PAGE_LINK_PROBLEM = "Link de uma página em vez do link da foto";

export const WEIGHT_IN_KILOGRAMS_PROBLEM = "O peso parece estar em quilos";

export const EMPTY_NUMBER_PROBLEM = "Célula vazia";

export const NOT_A_NUMBER_PROBLEM = "Não é um número";

export const NEGATIVE_NUMBER_PROBLEM = "Número negativo";

export const CURRENCY_OR_SPACE_PROBLEM = "Tem R$ ou espaço junto do número";

export const THOUSANDS_DOT_PROBLEM = "Tem ponto de milhar";

export const UNCLEAR_CENTS_PROBLEM = "Não dá para saber onde começam os centavos";

export const ABOVE_LIMIT_PROBLEM = "Acima do máximo aceito";

export const FRACTIONAL_STOCK_PROBLEM = "Estoque com casas decimais";

export const CELL_PROBLEMS: readonly string[] = [
  EXCEL_ERROR_PROBLEM,
  EXCEL_SCIENTIFIC_PROBLEM,
  PAGE_LINK_PROBLEM,
  WEIGHT_IN_KILOGRAMS_PROBLEM,
  EMPTY_NUMBER_PROBLEM,
  NOT_A_NUMBER_PROBLEM,
  NEGATIVE_NUMBER_PROBLEM,
  CURRENCY_OR_SPACE_PROBLEM,
  THOUSANDS_DOT_PROBLEM,
  UNCLEAR_CENTS_PROBLEM,
  ABOVE_LIMIT_PROBLEM,
  FRACTIONAL_STOCK_PROBLEM,
];

export function cellProblemReason(label: string, problem: string, howToFix: string): string {
  return `${label}: ${problem}. ${howToFix}`;
}

/** Like `cellProblemReason`, with the value as received, for screens that show only the reason. */
export function cellValueProblemReason(
  label: string,
  received: string,
  problem: string,
  howToFix: string,
): string {
  return `${label}: ${problem} (recebido: "${received}"). ${howToFix}`;
}

/** The ` (recebido: "...")` part: the supplier panel shows the received value in its own field. */
const RECEIVED_VALUE = /^ \(recebido: ".*?"\)(?=\. )/;

/** The problem and the fix of a reason detail, or null when it is not one of `CELL_PROBLEMS`. */
export function splitCellProblem(detail: string): { problem: string; howToFix: string } | null {
  for (const problem of CELL_PROBLEMS) {
    if (!detail.startsWith(problem)) {
      continue;
    }
    const rest = detail.slice(problem.length).replace(RECEIVED_VALUE, "");
    if (rest.startsWith(". ")) {
      return { problem, howToFix: rest.slice(2) };
    }
  }
  return null;
}
