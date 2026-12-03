import { MAX_PRODUCT_STOCK } from "../schemas/admin-suppliers.ts";
import { LISTING_MAX_PRICE_CENTS } from "../schemas/stores.ts";
import {
  ABOVE_LIMIT_PROBLEM,
  cellValueProblemReason,
  CURRENCY_OR_SPACE_PROBLEM,
  EMPTY_NUMBER_PROBLEM,
  FRACTIONAL_STOCK_PROBLEM,
  NEGATIVE_NUMBER_PROBLEM,
  NOT_A_NUMBER_PROBLEM,
  THOUSANDS_DOT_PROBLEM,
  UNCLEAR_CENTS_PROBLEM,
} from "./product-csv-problems.ts";

/**
 * The product CSV's money and stock cells. The template asks for "12,90" and "25", with no R$ and
 * no thousands dot; anything else is refused with the value and how to write it, never guessed.
 */

/** "12", "12,9", "12.90": one decimal separator before at most two cents digits. */
const CSV_MONEY = /^(\d+)(?:[,.](\d{1,2}))?$/;
/** "1.234" or "1.234,56": dots grouping thousands. */
const THOUSANDS_GROUPED = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/;
const WHOLE_NUMBER = /^\d+$/;
/** "2,5" or "1.000,5": a number with a fraction, with or without thousands dots. */
const DECIMAL_NUMBER = /^\d[\d.]*[,.]\d+$/;
const NUMBER_CHARACTERS = /^[\d.,]+$/;

const MONEY_EXAMPLE = "como 12,90";
/** The highest price the import takes, written as the CSV asks for it ("1000000,00"). */
const MAX_MONEY_TEXT = `${Math.floor(LISTING_MAX_PRICE_CENTS / 100)},${String(LISTING_MAX_PRICE_CENTS % 100).padStart(2, "0")}`;

/** Decimal separator is unambiguous; grouping separators and rounding are rejected. */
export function parseCsvMoney(input: string): number | null {
  const match = CSV_MONEY.exec(input.trim());
  if (match === null) {
    return null;
  }
  const [, integer = "0", fraction = ""] = match;
  const cents = Number(integer) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents > LISTING_MAX_PRICE_CENTS) {
    return null;
  }
  return cents;
}

type CellReading = { readonly value: number } | { readonly reason: string };

interface CellProblem {
  readonly problem: string;
  readonly howToFix: string;
}

function moneyProblem(text: string): CellProblem {
  if (/R\$|\s/i.test(text)) {
    return { problem: CURRENCY_OR_SPACE_PROBLEM, howToFix: `Deixe só o número, ${MONEY_EXAMPLE}` };
  }
  if (text.startsWith("-")) {
    return { problem: NEGATIVE_NUMBER_PROBLEM, howToFix: "Tire o sinal de menos" };
  }
  if (THOUSANDS_GROUPED.test(text)) {
    const withoutDots = text.replaceAll(".", "");
    return { problem: THOUSANDS_DOT_PROBLEM, howToFix: `Escreva sem o ponto: ${withoutDots}` };
  }
  if (CSV_MONEY.test(text)) {
    return {
      problem: ABOVE_LIMIT_PROBLEM,
      howToFix: `Confira o valor; o máximo é ${MAX_MONEY_TEXT}`,
    };
  }
  if (!NUMBER_CHARACTERS.test(text)) {
    return {
      problem: NOT_A_NUMBER_PROBLEM,
      howToFix: `Escreva o valor em reais, ${MONEY_EXAMPLE}`,
    };
  }
  return {
    problem: UNCLEAR_CENTS_PROBLEM,
    howToFix: `Use a vírgula só antes dos centavos, com até 2 números depois dela, ${MONEY_EXAMPLE}`,
  };
}

/** A filled-in money cell in cents, or why it cannot be read; an empty one is refused. */
export function readCsvMoneyCell(label: string, text: string): CellReading {
  if (text === "") {
    return {
      reason: cellValueProblemReason(
        label,
        text,
        EMPTY_NUMBER_PROBLEM,
        `Preencha o valor, ${MONEY_EXAMPLE}`,
      ),
    };
  }
  const cents = parseCsvMoney(text);
  if (cents !== null) {
    return { value: cents };
  }
  const { problem, howToFix } = moneyProblem(text);
  return { reason: cellValueProblemReason(label, text, problem, howToFix) };
}

function stockProblem(text: string): CellProblem {
  if (WHOLE_NUMBER.test(text)) {
    return { problem: ABOVE_LIMIT_PROBLEM, howToFix: `Use no máximo ${MAX_PRODUCT_STOCK}` };
  }
  if (/^-\d/.test(text)) {
    return { problem: NEGATIVE_NUMBER_PROBLEM, howToFix: "Use 0 quando não houver unidades" };
  }
  if (THOUSANDS_GROUPED.test(text) && !text.includes(",")) {
    const withoutDots = text.replaceAll(".", "");
    return { problem: THOUSANDS_DOT_PROBLEM, howToFix: `Escreva sem o ponto: ${withoutDots}` };
  }
  if (DECIMAL_NUMBER.test(text)) {
    return {
      problem: FRACTIONAL_STOCK_PROBLEM,
      howToFix: "Use um número inteiro de unidades, como 25",
    };
  }
  return {
    problem: NOT_A_NUMBER_PROBLEM,
    howToFix: "Escreva a quantidade só com números, como 25",
  };
}

/** The stock cell as whole units, or why it cannot be read. */
export function readCsvStockCell(label: string, text: string): CellReading {
  if (text === "") {
    return {
      reason: cellValueProblemReason(
        label,
        text,
        EMPTY_NUMBER_PROBLEM,
        "Preencha a quantidade; use 0 quando não houver unidades",
      ),
    };
  }
  const stock = Number(text);
  if (WHOLE_NUMBER.test(text) && stock <= MAX_PRODUCT_STOCK) {
    return { value: stock };
  }
  const { problem, howToFix } = stockProblem(text);
  return { reason: cellValueProblemReason(label, text, problem, howToFix) };
}
