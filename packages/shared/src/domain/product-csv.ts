import { z } from "zod";
import { CONTACT_REFUSAL_MESSAGES } from "../schemas/contact-guard.ts";
import { validationError } from "../runtime/errors.ts";
import {
  adminProductValuesSchema,
  knownCostCentsSchema,
  MAX_PRODUCT_CSV_BYTES,
  MAX_PRODUCT_CSV_ROWS,
  MAX_PRODUCT_STOCK,
} from "../schemas/admin-suppliers.ts";
import { freeText } from "../schemas/common.ts";
import { hasEmoji, removeEmojis } from "./emoji.ts";
import { PRODUCT_CSV_ATTRIBUTE_COLUMNS, parseCsvAttributes } from "./product-csv-attributes.ts";
import { PRODUCT_CSV_FISCAL_COLUMNS, parseCsvFiscal } from "./product-csv-fiscal.ts";
import { productFiscalPatchSchema, type ProductFiscalPatch } from "./product-fiscal.ts";
import {
  cellProblemReason,
  EXCEL_ERROR_PROBLEM,
  EXCEL_SCIENTIFIC_PROBLEM,
} from "./product-csv-problems.ts";
import { parseCsvMoney, readCsvMoneyCell, readCsvStockCell } from "./product-csv-numbers.ts";
import { pageLinkReasons } from "./product-csv-image-links.ts";
import { columnGuide } from "./supplier-panel-import-columns.ts";
import { MAX_GRID_OPTION_LENGTH, MAX_MODEL_CODE_LENGTH, modelCodeKey } from "./product-grid.ts";

export { parseCsvMoney };

export const PRODUCT_CSV_TEMPLATE =
  "\uFEFFsku;titulo;descricao;custo;estoque;categoria;imagens;ativo;preco_sugerido;marca;modelo;gtin;peso_g;altura_cm;largura_cm;comprimento_cm;ncm;origem;unidade;cest;peso_liquido_g;cfop_estado;cfop_fora;csosn_cst;cst_pis_cofins\r\nEXEMPLO-001;Produto de exemplo;Descrição do produto;12,90;10;;https://example.com/produto.jpg;sim;19,90;Marca Exemplo;MOD-01;7891234567895;350;10;15;20;6402.99.90;0;PAR;;300;;;;\r\n";
const requiredColumns = ["sku", "titulo", "custo", "estoque"];
const allowedColumns = [
  ...requiredColumns,
  "descricao",
  "categoria",
  "imagens",
  "ativo",
  "preco_sugerido",
  ...PRODUCT_CSV_ATTRIBUTE_COLUMNS,
  ...PRODUCT_CSV_FISCAL_COLUMNS,
];
/**
 * A colour and size grid in the spreadsheet: rows sharing a "codigo_modelo" are one grid, each
 * row one combination. Accepted only while grids are on (PRODUCT_GRID_ENABLED).
 */
export const PRODUCT_CSV_GRID_COLUMNS = ["codigo_modelo", "cor", "tamanho"] as const;

/** The grid cells of a row, set only when its "codigo_modelo" is filled. */
export interface ProductCsvGridCells {
  readonly modelCode: string;
  readonly color: string | null;
  readonly size: string | null;
}

export interface ProductCsvError {
  line: number;
  reason: string;
}
interface CsvRecord {
  line: number;
  fields: string[];
  error: string | null;
}
interface CsvCursor {
  fields: string[];
  field: string;
  quoted: boolean;
  closed: boolean;
  line: number;
  startLine: number;
  error: string | null;
  records: CsvRecord[];
}
export interface ProductCsvRow {
  line: number;
  product: Omit<
    z.infer<typeof adminProductValuesSchema>,
    "categoryId" | "suggestedPriceCents" | "fiscal"
  > & {
    categorySlug: string | null;
    /** Only the fiscal cells the line fills; the others keep what the product has. */
    fiscal?: ProductFiscalPatch | undefined;
    suggestedPriceCents?: number | undefined;
    active?: boolean | undefined;
    grid?: ProductCsvGridCells | undefined;
  };
}

export interface ParseProductCsvOptions {
  /** Grids are on: "codigo_modelo", "cor" and "tamanho" are known columns. */
  readonly gridColumns?: boolean;
  /**
   * A stock above `MAX_PRODUCT_STOCK` (a supplier's "unlimited" 99999999) is lowered to it instead
   * of refusing the line, which would hold back the whole all-or-nothing import.
   */
  readonly capStock?: boolean;
}
export interface ParsedProductCsv {
  rows: ProductCsvRow[];
  errors: ProductCsvError[];
  /** Valid rows whose description came with emojis, stored without them (Mercado Livre refuses them). */
  emojisRemoved: number;
  /** Codes whose stock was lowered to `MAX_PRODUCT_STOCK` (only with `capStock`). */
  stockCapped: string[];
  /** Valid rows whose NCM, CEST or GTIN got back the leading zeros a spreadsheet dropped. */
  zerosRestored: ZerosRestored;
}

export interface ZerosRestored {
  ncm: number;
  cest: number;
  gtin: number;
}

const ZERO_RESTORING_COLUMNS = ["ncm", "cest", "gtin"] as const;

/** The stored code of a column that may get its leading zeros back, or undefined when blank. */
function storedCode(product: ProductCsvRow["product"], column: keyof ZerosRestored): unknown {
  if (column === "gtin") {
    return product.mercadoLivreAttributes?.GTIN;
  }
  return product.fiscal?.[column];
}

// The cell said "4090000" and the product stores "04090000": the parsers padded it.
function restoredZeroColumns(
  record: CsvRecord,
  headers: readonly string[],
  product: ProductCsvRow["product"],
): (keyof ZerosRestored)[] {
  return ZERO_RESTORING_COLUMNS.filter((column) => {
    const cell = readCell(record.fields[headers.indexOf(column)] ?? "", column);
    const stored = storedCode(product, column);
    return (
      typeof stored === "string" && stored !== cell && stored === cell.padStart(stored.length, "0")
    );
  });
}

/** The record with its stock cell lowered to the limit, or null when it is within it. */
function cappedStockRecord(record: CsvRecord, stockColumn: number): CsvRecord | null {
  if (stockColumn < 0) {
    return null;
  }
  const cell = (record.fields[stockColumn] ?? "").trim();
  if (!/^\d+$/.test(cell) || Number(cell) <= MAX_PRODUCT_STOCK) {
    return null;
  }
  return { ...record, fields: record.fields.with(stockColumn, String(MAX_PRODUCT_STOCK)) };
}

function isGridColumn(column: string): boolean {
  return PRODUCT_CSV_GRID_COLUMNS.some((gridColumn) => gridColumn === column);
}

/**
 * 123456 → "1234,56": what `parseCsvMoney` reads back. No thousands separator, since the import
 * refuses one ("1.234" could be 1234 or 1,234).
 *
 * @throws {Error} When `cents` is not a non-negative safe integer.
 */
export function formatCsvMoney(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new Error(`Money in cents must be a non-negative integer, got ${cents}`);
  }
  const fraction = String(cents % 100).padStart(2, "0");
  return `${Math.floor(cents / 100)},${fraction}`;
}

/**
 * Excel runs a cell that starts with "=", "+" or "@" (or "-" before a digit or sign) as a
 * formula; a leading apostrophe keeps it text. A "- item" list in a description is left as it is.
 */
const FORMULA_START = /^(?:[=+@\t\r]|-(?=[\d=+@(]))/;

/** The cell as text a spreadsheet will not run; the import drops the apostrophe again. */
export function guardFormulaCell(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}

/** Drops the apostrophe `guardFormulaCell` adds, so an exported file imports back unchanged. */
function readFormulaGuardedCell(value: string): string {
  return value.startsWith("'") && FORMULA_START.test(value.slice(1)) ? value.slice(1) : value;
}

/**
 * Zero-width characters and soft hyphens come along when a code is copied from a web page; kept,
 * "A-1" and "A-1" with an invisible character would be two products that look the same.
 */
const INVISIBLE_CHARACTERS = /[\u00AD\u200B\u2060\uFEFF]/g;
const IDENTIFIER_JOINERS = /[\u200C\u200D]/g;

/**
 * What other systems export for "no value". Read as text, a product went on sale titled "NULL"
 * or described as "undefined"; read as empty, a required cell is refused like any blank one.
 */
const EMPTY_MARKERS: ReadonlySet<string> = new Set(["null", "undefined", "nan", "n/a", "-", "—"]);

function readCell(raw: string, column: string): string {
  const cleaned = raw.replaceAll(INVISIBLE_CHARACTERS, "");
  const cell = (
    column === "sku" || column === "codigo_modelo"
      ? cleaned.replaceAll(IDENTIFIER_JOINERS, "")
      : cleaned
  ).trim();

  if (EMPTY_MARKERS.has(cell.toLowerCase())) {
    return "";
  }

  return readFormulaGuardedCell(cell);
}

function finishRecord(cursor: CsvCursor): CsvCursor {
  const fields = [...cursor.fields, cursor.field.trim()];
  const record = { line: cursor.startLine, fields, error: cursor.error };
  const records =
    fields.some((field) => field.length > 0) || cursor.error
      ? [...cursor.records, record]
      : cursor.records;
  if (records.length > MAX_PRODUCT_CSV_ROWS + 1) {
    throw validationError(`O CSV aceita no máximo ${MAX_PRODUCT_CSV_ROWS} linhas de produtos`);
  }
  return {
    ...cursor,
    records,
    fields: [],
    field: "",
    closed: false,
    error: null,
    startLine: cursor.line + 1,
  };
}

/**
 * Far above the template's columns. Without a ceiling, one 2 MiB line of delimiters becomes
 * millions of fields, each copying the ones before it, and the import blocks the server.
 */
const MAX_CSV_COLUMNS = 50;

function readUnquoted(cursor: CsvCursor, character: string, delimiter: string): CsvCursor {
  if (character === delimiter && cursor.fields.length >= MAX_CSV_COLUMNS) {
    throw validationError(`Cada linha do CSV aceita no máximo ${MAX_CSV_COLUMNS} colunas`);
  }
  if (character === delimiter) {
    return { ...cursor, fields: [...cursor.fields, cursor.field.trim()], field: "", closed: false };
  }
  if (character === "\n") {
    return { ...finishRecord(cursor), line: cursor.line + 1 };
  }
  if (character === '"' && cursor.field.length === 0 && !cursor.closed) {
    return { ...cursor, quoted: true };
  }
  const error = character === '"' || cursor.closed ? "Aspas inválidas no CSV" : cursor.error;
  return { ...cursor, error, field: cursor.field + character };
}

function tokenize(content: string, delimiter: string): CsvRecord[] {
  let cursor: CsvCursor = {
    fields: [],
    field: "",
    quoted: false,
    closed: false,
    line: 1,
    startLine: 1,
    error: null,
    records: [],
  };
  for (let index = 0; index < content.length; index += 1) {
    const character = content[index] ?? "";
    if (!cursor.quoted) {
      cursor = readUnquoted(cursor, character, delimiter);
      continue;
    }
    if (character === '"' && content[index + 1] === '"') {
      cursor = { ...cursor, field: cursor.field + '"' };
      index += 1;
      continue;
    }
    if (character === '"') {
      cursor = { ...cursor, quoted: false, closed: true };
      continue;
    }
    cursor = {
      ...cursor,
      field: cursor.field + character,
      line: cursor.line + (character === "\n" ? 1 : 0),
    };
  }
  if (cursor.quoted) {
    cursor = { ...cursor, error: "Campo com aspas não foi fechado" };
  }
  return finishRecord(cursor).records;
}

function parseActive(value: string): boolean | null | undefined {
  if (value === "") {
    return undefined;
  }
  if (["sim", "true", "1"].includes(value.toLowerCase())) {
    return true;
  }
  if (["não", "nao", "false", "0"].includes(value.toLowerCase())) {
    return false;
  }
  return null;
}

const csvRowSchema = adminProductValuesSchema
  .omit({ categoryId: true, suggestedPriceCents: true, fiscal: true })
  .extend({
    fiscal: productFiscalPatchSchema.optional(),
    costCents: knownCostCentsSchema,
    categorySlug: freeText().trim().max(100).nullable(),
    suggestedPriceCents: adminProductValuesSchema.shape.suggestedPriceCents.optional(),
    active: z.boolean().optional(),
  });
const fieldLabels: Record<string, string> = {
  sku: "SKU",
  title: "Título",
  description: "Descrição",
  costCents: "Custo",
  suggestedPriceCents: "Preço sugerido",
  stock: "Estoque",
  imageUrls: "Imagens",
  active: "Ativo",
  categorySlug: "Categoria",
  mercadoLivreAttributes: "Atributos do Mercado Livre",
  fiscal: "Dados fiscais",
};

/** Money and stock rules write their own message, with the value received and what to do. */
const SPECIFIC_MESSAGE_FIELDS: ReadonlySet<string> = new Set([
  "costCents",
  "suggestedPriceCents",
  "stock",
]);

/** A contact refusal says what is not allowed; any other bad cell keeps the short wording. */
function issueReason(field: string, message: string): string {
  if (CONTACT_REFUSAL_MESSAGES.includes(message) || SPECIFIC_MESSAGE_FIELDS.has(field)) {
    return message;
  }
  return "valor inválido";
}

type NumberReading = ReturnType<typeof readCsvMoneyCell>;

interface NumberCells {
  readonly costCents: number | null;
  readonly stock: number | null;
  readonly suggestedPriceCents: number | null | undefined;
  readonly reasons: readonly string[];
  /** Fields already explained in `reasons`, so the schema does not report them again. */
  readonly failedFields: ReadonlySet<string>;
}

function readingValue(reading: NumberReading): number | null {
  return "value" in reading ? reading.value : null;
}

function readNumberCells(values: Readonly<Record<string, string>>): NumberCells {
  const suggestedPrice = values.preco_sugerido ?? "";
  const cost = readCsvMoneyCell("Custo", values.custo ?? "");
  const stock = readCsvStockCell("Estoque", values.estoque ?? "");
  // An empty suggested price keeps the current one.
  const suggested =
    suggestedPrice === "" ? undefined : readCsvMoneyCell("Preço sugerido", suggestedPrice);
  const readings: readonly (readonly [string, NumberReading | undefined])[] = [
    ["costCents", cost],
    ["stock", stock],
    ["suggestedPriceCents", suggested],
  ];
  const failed = readings.flatMap(([field, reading]) =>
    reading !== undefined && "reason" in reading ? [{ field, reason: reading.reason }] : [],
  );
  return {
    costCents: readingValue(cost),
    stock: readingValue(stock),
    suggestedPriceCents: suggested === undefined ? undefined : readingValue(suggested),
    reasons: failed.map((entry) => entry.reason),
    failedFields: new Set(failed.map((entry) => entry.field)),
  };
}

/**
 * The template separates photos with "|", but people also use a comma or a space; read as one
 * link, two photos became a broken one. A comma inside a link (an image size) is kept: only one
 * before the next "http" separates. A space left inside a link is encoded, as a browser does.
 */
const IMAGE_SEPARATOR = /\s*\|\s*|[\s,;]+(?=https?:\/\/)/i;

function splitImageUrls(cell: string): string[] {
  return cell
    .split(IMAGE_SEPARATOR)
    .map((url) => url.trim().replaceAll(/\s+/g, "%20"))
    .filter((url) => url.length > 0);
}

function rowCandidate(
  values: Readonly<Record<string, string>>,
  sku: string,
  numbers: NumberCells,
  extras: { mercadoLivreAttributes: Record<string, string>; fiscal: ProductFiscalPatch },
) {
  return {
    sku,
    title: values.titulo,
    description: removeEmojis(values.descricao ?? ""),
    costCents: numbers.costCents,
    stock: numbers.stock,
    categorySlug: values.categoria || null,
    imageUrls: splitImageUrls(values.imagens ?? ""),
    active: parseActive(values.ativo ?? ""),
    suggestedPriceCents: numbers.suggestedPriceCents,
    mercadoLivreAttributes: extras.mercadoLivreAttributes,
    fiscal: extras.fiscal,
  };
}

function cellOrNull(value: string | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed === "" ? null : trimmed;
}

// The row's grid cells, or why they cannot make a combination.
function gridCells(
  values: Readonly<Record<string, string>>,
): { cells: ProductCsvGridCells | undefined } | { reason: string } {
  const typedCode = cellOrNull(values.codigo_modelo);
  const modelCode = typedCode === null ? null : modelCodeKey(typedCode);
  const color = cellOrNull(values.cor);
  const size = cellOrNull(values.tamanho);
  if (modelCode === null) {
    return color === null && size === null
      ? { cells: undefined }
      : {
          reason:
            "Código do modelo: informe o mesmo código em todas as cores e tamanhos do produto. Exemplo: TENIS-CASUAL",
        };
  }
  if (modelCode.length > MAX_MODEL_CODE_LENGTH) {
    return {
      reason: `Código do modelo: use até ${MAX_MODEL_CODE_LENGTH} caracteres (recebido: ${modelCode.length})`,
    };
  }
  if (color === null && size === null) {
    return {
      reason:
        "Cor e tamanho: informe a cor, o tamanho ou os dois desta variação. Exemplo: Preto e 38",
    };
  }
  const tooLong = [color, size].find(
    (name) => name !== null && name.length > MAX_GRID_OPTION_LENGTH,
  );
  if (tooLong !== undefined && tooLong !== null) {
    return {
      reason: `Cor e tamanho: use até ${MAX_GRID_OPTION_LENGTH} letras (recebido: "${tooLong}")`,
    };
  }
  return { cells: { modelCode, color, size } };
}

/** What Excel writes in a cell whose formula failed, in Portuguese and in English. */
const EXCEL_ERROR_CELL =
  /^#(?:N\/D|N\/A|REF!|VALOR!|VALUE!|DIV\/0!|NOME\?|NAME\?|NUM!|NULO!|NULL!|SPILL!|DESPEJAR!|CALC!)$/i;

/**
 * "7,89123E+12": Excel shortens a long numeric code and drops its last digits, so two codes
 * become the same one and a line could update another product.
 */
const EXCEL_SCIENTIFIC_NUMBER = /^[+-]?\d+(?:[.,]\d+)?e[+-]?\d+$/i;
const IMPORT_IDENTIFIER_COLUMNS = ["sku", "codigo_modelo"] as const;

// A failed formula is never a product's code or name: "#REF!" went on sale as a title.
function excelErrorReasons(values: Readonly<Record<string, string>>): string[] {
  return Object.entries(values)
    .filter(([, value]) => EXCEL_ERROR_CELL.test(value))
    .map(([column]) =>
      cellProblemReason(
        columnGuide(column)?.label ?? column,
        EXCEL_ERROR_PROBLEM,
        "Corrija a fórmula ou digite o valor no lugar dela",
      ),
    );
}

// Cells Excel broke are refused before anything else reads them as a value.
function excelDamageReasons(values: Readonly<Record<string, string>>): string[] {
  const scientificCodes = IMPORT_IDENTIFIER_COLUMNS.filter((column) =>
    EXCEL_SCIENTIFIC_NUMBER.test(values[column] ?? ""),
  ).map((column) =>
    cellProblemReason(
      columnGuide(column)?.label ?? column,
      EXCEL_SCIENTIFIC_PROBLEM,
      "Formate a coluna como Texto e digite o código completo de novo",
    ),
  );
  return [...excelErrorReasons(values), ...scientificCodes];
}

function validateRecord(
  record: CsvRecord,
  headers: string[],
  seen: Set<string>,
): ProductCsvRow | ProductCsvError {
  if (record.error) {
    return { line: record.line, reason: record.error };
  }
  if (record.fields.length !== headers.length) {
    return { line: record.line, reason: "Quantidade de colunas diferente do cabeçalho" };
  }
  const values = Object.fromEntries(
    headers.map((header, index) => [header, readCell(record.fields[index] ?? "", header)]),
  );
  // Same form the schema stores (trimmed, NFC), so "CAFÉ-01" twice in two encodings is caught.
  const sku = (values.sku ?? "").trim().normalize("NFC");
  const excelDamage = excelDamageReasons(values);
  if (excelDamage.length > 0) {
    return { line: record.line, reason: excelDamage.join("; ") };
  }

  if (seen.has(sku)) {
    return { line: record.line, reason: `Código repetido no arquivo: ${sku}` };
  }
  seen.add(sku);
  const attributes = parseCsvAttributes(values);
  const fiscal = parseCsvFiscal(values);
  const grid = gridCells(values);
  const numbers = readNumberCells(values);
  const parsed = csvRowSchema.safeParse(
    rowCandidate(values, sku, numbers, {
      mercadoLivreAttributes: "attributes" in attributes ? attributes.attributes : {},
      fiscal: "fiscal" in fiscal ? fiscal.fiscal : {},
    }),
  );
  // Every bad cell at once (schema fields, then Mercado Livre attributes), so one round of
  // fixes clears the line instead of a new error showing up after each one.
  const reasons = [
    ...numbers.reasons,
    ...(parsed.success
      ? []
      : parsed.error.issues
          .filter((issue) => !numbers.failedFields.has(String(issue.path[0])))
          .map((issue) => {
            const field = String(issue.path[0]);
            return `${fieldLabels[field] ?? "Linha"}: ${issueReason(field, issue.message)}`;
          })),
    ...("reason" in attributes ? [attributes.reason] : []),
    ...("reason" in fiscal ? [fiscal.reason] : []),
    ...("reason" in grid ? [grid.reason] : []),
    ...pageLinkReasons(splitImageUrls(values.imagens ?? "")),
  ];
  if (!parsed.success || reasons.length > 0) {
    return { line: record.line, reason: reasons.join("; ") };
  }
  const cells = "cells" in grid ? grid.cells : undefined;
  return {
    line: record.line,
    product: cells === undefined ? parsed.data : { ...parsed.data, grid: cells },
  };
}

const UNREADABLE_HEADER_MESSAGE =
  "A primeira linha da planilha não bate com o modelo. Toque em Baixar modelo e copie seus dados nele.";

export function parseProductCsv(
  input: string,
  options: ParseProductCsvOptions = {},
): ParsedProductCsv {
  if (new TextEncoder().encode(input).byteLength > MAX_PRODUCT_CSV_BYTES) {
    throw validationError("O arquivo CSV deve ter no máximo 2 MiB");
  }
  const content = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const firstLine = content.split("\n", 1)[0] ?? "";
  const records = tokenize(content, firstLine.includes(";") ? ";" : ",");
  const [header, ...recordsToValidate] = records;
  if (!header || header.error) {
    throw validationError(UNREADABLE_HEADER_MESSAGE);
  }
  const headers = header.fields.map((field) => field.toLowerCase());
  if (
    new Set(headers).size !== headers.length ||
    requiredColumns.some((column) => !headers.includes(column)) ||
    headers.some(
      (column) =>
        !allowedColumns.includes(column) && !(options.gridColumns === true && isGridColumn(column)),
    )
  ) {
    throw validationError("Cabeçalho inválido. Use o modelo CSV disponibilizado");
  }
  if (recordsToValidate.length === 0) {
    throw validationError("O CSV não contém produtos");
  }
  const result: ParsedProductCsv = {
    rows: [],
    errors: [],
    emojisRemoved: 0,
    stockCapped: [],
    zerosRestored: { ncm: 0, cest: 0, gtin: 0 },
  };
  const stockColumn = headers.indexOf("estoque");
  const seen = new Set<string>();
  const descriptionColumn = headers.indexOf("descricao");
  for (const original of recordsToValidate) {
    const capped = options.capStock === true ? cappedStockRecord(original, stockColumn) : null;
    const record = capped ?? original;
    const validated = validateRecord(record, headers, seen);
    if ("reason" in validated) {
      result.errors.push(validated);
      continue;
    }
    result.rows.push(validated);
    if (capped !== null) {
      result.stockCapped.push(validated.product.sku);
    }
    if (hasEmoji(record.fields[descriptionColumn] ?? "")) {
      result.emojisRemoved += 1;
    }
    for (const column of restoredZeroColumns(record, headers, validated.product)) {
      result.zerosRestored[column] += 1;
    }
  }
  return result;
}

const STOCK_LIMIT = new Intl.NumberFormat("pt-BR").format(MAX_PRODUCT_STOCK);
const MAX_LISTED_CODES = 5;

/** Told in the import preview when stocks were lowered to the limit; null when none was. */
export function stockCappedNotice(codes: readonly string[]): string | null {
  if (codes.length === 0) {
    return null;
  }
  if (codes.length === 1) {
    return `O produto ${codes[0]} tinha estoque acima de ${STOCK_LIMIT} e entra com ${STOCK_LIMIT}, o máximo aceito.`;
  }
  const listed = codes.slice(0, MAX_LISTED_CODES).join(", ");
  const rest = codes.length > MAX_LISTED_CODES ? ` e mais ${codes.length - MAX_LISTED_CODES}` : "";
  return `${codes.length} produtos tinham estoque acima de ${STOCK_LIMIT} (${listed}${rest}) e entram com ${STOCK_LIMIT}, o máximo aceito.`;
}

const ZERO_RESTORED_LABELS: Readonly<Record<keyof ZerosRestored, string>> = {
  ncm: "NCM",
  cest: "CEST",
  gtin: "GTIN",
};

function productCount(products: number): string {
  return products === 1 ? "1 produto" : `${PRODUCT_COUNT.format(products)} produtos`;
}

const PRODUCT_COUNT = new Intl.NumberFormat("pt-BR");

/**
 * One notice for every code a spreadsheet dropped leading zeros from, so a catalog of food (NCM
 * from 01 to 09) does not show one warning per line. Null when no code was padded.
 */
export function zerosRestoredNotice(restored: ZerosRestored): string | null {
  const parts = ZERO_RESTORING_COLUMNS.filter((column) => restored[column] > 0).map(
    (column) => `${ZERO_RESTORED_LABELS[column]} de ${productCount(restored[column])}`,
  );
  if (parts.length === 0) {
    return null;
  }
  const listed =
    parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} e ${parts.at(-1)}`;
  return `A planilha apagou o zero da frente de alguns códigos e nós completamos: ${listed}. Confira se estão certos antes de importar.`;
}
