import { validationError } from "../runtime/errors.ts";
import { parseBrlToCents } from "./money.ts";
import type { XlsxSheet } from "../runtime/xlsx-reader.ts";
import { MAX_PRODUCT_CSV_BYTES, MAX_PRODUCT_CSV_ROWS } from "../schemas/admin-suppliers.ts";
import {
  type CatalogGridRecord,
  type CatalogRecord,
  groupCatalogGrids,
  MAX_CATALOG_IMAGES,
} from "./catalog-spreadsheet-grid.ts";
import { PRODUCT_CSV_GRID_COLUMNS } from "./product-csv.ts";

/**
 * Turns supplier spreadsheets into the product CSV accepted by the admin import.
 * The supplier catalog (EnvioVelox export) is the source of SKU, cost and stock.
 * A Shopee listing export is optional: matched by SKU, it supplies the suggested price,
 * the marketplace title, description and extra images.
 */

export type SpreadsheetKind = "supplier-catalog" | "shopee-listings";

export interface SpreadsheetRow {
  /** Row number as shown by the spreadsheet application. */
  readonly rowNumber: number;
  readonly values: ReadonlyMap<string, string>;
}

export interface DetectedSpreadsheet {
  readonly kind: SpreadsheetKind;
  readonly source: string;
  readonly headers: readonly string[];
  readonly rows: readonly SpreadsheetRow[];
}

export interface CatalogCategory {
  readonly name: string;
  readonly slug: string;
}

export interface CatalogSourceLine {
  /** First physical line of the record in the generated CSV. */
  readonly csvLine: number;
  readonly source: string;
  readonly rowNumber: number;
  readonly sku: string;
}

export interface CatalogImport {
  readonly csv: string;
  readonly productCount: number;
  readonly enrichedCount: number;
  /** Shopee SKUs without a supplier product: they cannot be imported without cost and stock. */
  readonly unmatchedListingSkus: readonly string[];
  readonly lines: readonly CatalogSourceLine[];
}

export const SPREADSHEET_KIND_LABEL: Record<SpreadsheetKind, string> = {
  "supplier-catalog": "Catálogo do fornecedor",
  "shopee-listings": "Anúncios da Shopee",
};

const HEADER_SEARCH_ROWS = 10;
const MAX_TITLE_LENGTH = 300;
const MAX_DESCRIPTION_LENGTH = 20_000;
const MAX_CENTS = 2_147_483_647;
const SINGLE_SIZE = new Set(["unico", "u", "un", "tamanho unico"]);

const SPREADSHEET_KINDS: readonly SpreadsheetKind[] = ["supplier-catalog", "shopee-listings"];
const REQUIRED_HEADERS: Record<SpreadsheetKind, readonly string[]> = {
  "supplier-catalog": ["sku", "nome produto", "preco de venda", "estoque"],
  "shopee-listings": ["nome do produto", "sku da variacao", "preco"],
};

const CSV_HEADER = [
  "sku",
  "titulo",
  "descricao",
  "custo",
  "estoque",
  "categoria",
  "imagens",
  "preco_sugerido",
  "marca",
  "ncm",
  "origem",
  "peso_g",
];

export function normalizeHeader(header: string): string {
  return header
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function slugify(text: string): string {
  return normalizeHeader(text)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const isBlank = (value: string | undefined): boolean => value == null || value.trim().length === 0;

function detectKind(headers: readonly string[]): SpreadsheetKind | null {
  const present = new Set(headers);
  return (
    SPREADSHEET_KINDS.find((kind) =>
      REQUIRED_HEADERS[kind].every((header) => present.has(header)),
    ) ?? null
  );
}

interface SheetHeader {
  readonly kind: SpreadsheetKind;
  readonly index: number;
  readonly headers: readonly string[];
}

const isBlankRow = (cells: readonly string[]): boolean => cells.every((cell) => isBlank(cell));

/** Finds the header row among the first rows of a sheet and recognizes its layout. */
function findHeader(sheet: XlsxSheet): SheetHeader | null {
  const searchLimit = Math.min(sheet.rows.length, HEADER_SEARCH_ROWS);
  for (let index = 0; index < searchLimit; index += 1) {
    const headers = (sheet.rows[index] ?? []).map(normalizeHeader);
    const kind = detectKind(headers);
    if (kind != null) {
      return { kind, index, headers };
    }
  }
  return null;
}

/** Recognizes a sheet's layout and reads the rows under its header; null for an unknown sheet. */
export function detectSpreadsheet(sheet: XlsxSheet, fileName: string): DetectedSpreadsheet | null {
  const header = findHeader(sheet);
  if (header == null) {
    return null;
  }

  const { kind, index, headers } = header;
  const rows = sheet.rows.slice(index + 1).flatMap((cells, offset) => {
    if (isBlankRow(cells)) {
      return [];
    }

    const numbers = new Set(sheet.numberColumns?.[index + offset + 1] ?? []);
    const values = new Map(
      headers.map((name, column) => [
        name,
        readCell(cells[column] ?? "", name, numbers.has(column)),
      ]),
    );
    return [{ rowNumber: index + offset + 2, values }];
  });
  return { kind, source: `${fileName} › ${sheet.name}`, headers, rows };
}

/** "1.299" or "1.000.000": a thousands dot, which only text typed in a cell can carry. */
const THOUSANDS_GROUPED = /^\d{1,3}(?:\.\d{3})+$/;

/** The columns read as money or units, where text typed with thousands dots means a whole number. */
const AMOUNT_HEADERS: ReadonlySet<string> = new Set([
  "preco de custo",
  "preco de venda",
  "preco",
  "estoque",
]);

/**
 * A cell's trimmed text, with a thousands dot typed as text ("1.299") read as a whole number. A
 * number cell is left as it is: its "1.299" is one point two nine nine (typed "1,299" in Excel).
 */
function readCell(text: string, header: string, isNumber: boolean): string {
  const trimmed = text.trim();
  if (isNumber || !AMOUNT_HEADERS.has(header)) {
    return trimmed;
  }
  const compact = trimmed.replace(/[R$\s]/g, "");
  return THOUSANDS_GROUPED.test(compact) ? compact.replaceAll(".", "") : trimmed;
}

/**
 * Products under the header of a supplier catalog sheet, counted without reading them; null for
 * any other sheet. Detection keeps a header-wide map per row, so a 500-column header over 50
 * thousand near-empty rows took hundreds of MB before the product limit was checked.
 */
export function supplierCatalogRowCount(sheet: XlsxSheet): number | null {
  const header = findHeader(sheet);
  if (header?.kind !== "supplier-catalog") {
    return null;
  }

  const rows = sheet.rows.slice(header.index + 1);
  return rows.length - rows.filter(isBlankRow).length;
}

/** The refusal of an import past the product limit, the same wherever the limit is checked. */
export function tooManyProductsError() {
  return validationError(
    `A importação aceita no máximo ${MAX_PRODUCT_CSV_ROWS} produtos por vez. Divida a planilha do fornecedor`,
  );
}

/** Digits with one optional decimal point: `Number` alone also reads "0x10" and "1e3". */
const PLAIN_DECIMAL = /^-?\d+(?:\.\d+)?$/;

function parseDecimal(text: string): number | null {
  const normalized = text.replace(/[R$\s]/g, "").replace(",", ".");
  if (!PLAIN_DECIMAL.test(normalized)) {
    return null;
  }

  const value = Number(normalized);
  if (!Number.isFinite(value)) {
    return null;
  }

  return value;
}

/** Spreadsheet money arrives as binary floats (14.699999); round once to cents at the boundary. */
function toCents(text: string): number | null {
  // Text typed in Brazilian format ("1.299,90") is read as money; raw cell numbers are floats.
  if (text.includes(",")) {
    const cents = parseBrlToCents(text);
    return cents == null || cents < 0 || cents > MAX_CENTS ? null : cents;
  }
  const value = parseDecimal(text);
  if (value == null || value < 0) {
    return null;
  }

  const cents = Math.round(value * 100);
  if (cents > MAX_CENTS) {
    return null;
  }

  return cents;
}

function formatMoney(cents: number): string {
  return `${Math.trunc(cents / 100)},${String(cents % 100).padStart(2, "0")}`;
}

/** Invalid values pass through unchanged so the CSV validation reports them on the right line. */
function moneyField(text: string): string {
  const cents = toCents(text);
  if (cents == null) {
    return text;
  }
  return formatMoney(cents);
}

function stockField(text: string): string {
  const value = parseDecimal(text);
  if (value == null || value < 0 || !Number.isInteger(value)) {
    return text;
  }
  return String(value);
}

function supplierCost(values: ReadonlyMap<string, string>): string {
  const cost = toCents(values.get("preco de custo") ?? "");
  if (cost != null && cost > 0) {
    return formatMoney(cost);
  }
  return moneyField(values.get("preco de venda") ?? "");
}

const GRAMS_PER_KILOGRAM = 1000;
const NCM_DIGITS = 8;

/**
 * The sheet's NCM as the import reads it. A number cell loses the leading zero of chapters 01–09
 * (04090000 arrives as 4090000), and an all-zero NCM means "not filled": left as they came, either
 * one would stop the whole sheet.
 */
function ncmField(text: string): string {
  const trimmed = text.trim();
  if (/^0+$/.test(trimmed)) {
    return "";
  }
  if (/^\d{7}$/.test(trimmed)) {
    return trimmed.padStart(NCM_DIGITS, "0");
  }
  return trimmed;
}

const MIN_PACKAGE_GRAMS = 1;

/**
 * "Peso (Kg)" in whole grams (at least 1); a zero or blank weight is left blank. A fraction of a
 * gram under 10 g would read as kilograms typed in grams and stop the whole sheet.
 */
function weightGramsField(text: string): string {
  const kilograms = parseDecimal(text);
  if (kilograms === null) {
    return text.trim();
  }
  if (kilograms <= 0) {
    return kilograms === 0 ? "" : text.trim();
  }
  return String(Math.max(MIN_PACKAGE_GRAMS, Math.round(kilograms * GRAMS_PER_KILOGRAM)));
}

function numberedHeaders(headers: readonly string[], pattern: RegExp): string[] {
  return headers
    .flatMap((header) => {
      const position = pattern.exec(header)?.[1];
      return position == null ? [] : [{ header, position: Number.parseInt(position, 10) }];
    })
    .toSorted((first, second) => first.position - second.position)
    .map((entry) => entry.header);
}

function imagesFrom(values: ReadonlyMap<string, string>, headers: readonly string[]): string[] {
  return headers
    .map((header) => values.get(header) ?? "")
    .filter((url) => /^https?:\/\//i.test(url));
}

function variantCell(values: ReadonlyMap<string, string>, header: string): string | null {
  const cell = (values.get(header) ?? "").trim();
  if (cell === "" || SINGLE_SIZE.has(normalizeHeader(cell))) {
    return null;
  }
  return cell;
}

// A Shopee listing's name when it has one, the supplier's otherwise: a blank cell is no name.
function firstFilled(...candidates: readonly (string | undefined)[]): string {
  return candidates.map((text) => text?.trim() ?? "").find((text) => text !== "") ?? "";
}

function supplierTitle(values: ReadonlyMap<string, string>): string {
  const variant = [variantCell(values, "cor"), variantCell(values, "tamanho")].filter(
    (part) => part !== null,
  );
  const name = values.get("nome produto") ?? "";
  if (variant.length === 0) {
    return name;
  }
  return `${name} - ${variant.join(" ")}`;
}

function listingTitle(values: ReadonlyMap<string, string>): string {
  const name = values.get("nome do produto") ?? "";
  const variant = (values.get("nome da variacao") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (variant.length === 0) {
    return name;
  }
  return `${name} - ${variant.join(" ")}`;
}

function resolveCategory(
  values: ReadonlyMap<string, string>,
  categories: readonly CatalogCategory[],
): string {
  const bySlug = new Map(
    categories.flatMap((category) => [
      [category.slug, category.slug],
      [slugify(category.name), category.slug],
    ]),
  );
  const candidates = [values.get("categoria filho") ?? "", values.get("categoria pai") ?? ""]
    .map((candidate) => candidate.trim())
    .filter((candidate) => candidate !== "");
  for (const candidate of candidates) {
    const slug = bySlug.get(slugify(candidate));
    if (slug != null) {
      return slug;
    }
  }
  // An unknown name goes through as typed: the import takes the product without a category, as a
  // draft, and tells the supplier why (rule of 28/11/2026).
  return candidates.at(-1) ?? "";
}

interface Listing {
  readonly values: ReadonlyMap<string, string>;
  readonly images: readonly string[];
}

/** Products without variations only fill the reference SKU. */
function listingSku(values: ReadonlyMap<string, string>): string | null {
  const variationSku = values.get("sku da variacao") ?? "";
  if (!isBlank(variationSku)) {
    return variationSku;
  }

  const referenceSku = values.get("sku de referencia") ?? "";
  return isBlank(referenceSku) ? null : referenceSku;
}

function indexListings(sheets: readonly DetectedSpreadsheet[]): Map<string, Listing> {
  const listings = new Map<string, Listing>();
  for (const sheet of sheets) {
    const imageHeaders = [
      "imagem de capa [midia]",
      ...numberedHeaders(sheet.headers, /^imagem do produto (\d+) \[midia\]$/),
    ];
    for (const row of sheet.rows) {
      const sku = listingSku(row.values);
      if (sku == null || listings.has(sku)) {
        continue;
      }

      listings.set(sku, { values: row.values, images: imagesFrom(row.values, imageHeaders) });
    }
  }
  return listings;
}

function quoteCsv(value: string): string {
  return `"${value.replace(/\r\n?/g, "\n").replaceAll('"', '""')}"`;
}

function buildRecord(
  row: SpreadsheetRow,
  context: {
    imageHeaders: readonly string[];
    listing: Listing | undefined;
    categories: readonly CatalogCategory[];
  },
): CatalogRecord {
  const { values } = row;
  const { listing } = context;
  const listingDescription = listing?.values.get("descricao do produto [basico]") ?? "";
  const description = isBlank(listingDescription)
    ? (values.get("descricao") ?? "")
    : listingDescription;
  const title = listing == null ? supplierTitle(values) : listingTitle(listing.values);
  const images = [...imagesFrom(values, context.imageHeaders), ...(listing?.images ?? [])];
  const price = toCents(listing?.values.get("preco") ?? "");
  return {
    sku: values.get("sku") ?? "",
    title: title.slice(0, MAX_TITLE_LENGTH),
    modelTitle: firstFilled(listing?.values.get("nome do produto"), values.get("nome produto")),
    supplierName: (values.get("nome produto") ?? "").trim(),
    description: description.slice(0, MAX_DESCRIPTION_LENGTH),
    cost: supplierCost(values),
    stock: stockField(values.get("estoque") ?? ""),
    categorySlug: resolveCategory(values, context.categories),
    imageUrls: [...new Set(images)].slice(0, MAX_CATALOG_IMAGES),
    suggestedPrice: price == null || price === 0 ? "" : formatMoney(price),
    brand: (values.get("marca") ?? "").trim(),
    ncm: ncmField(values.get("ncm") ?? ""),
    origin: (values.get("origem") ?? "").trim(),
    weightGrams: weightGramsField(values.get("peso (kg)") ?? ""),
    color: variantCell(values, "cor"),
    size: variantCell(values, "tamanho"),
    enriched: listing != null,
  };
}

function recordFields(record: CatalogGridRecord, gridColumns: boolean): string[] {
  const fields = [
    record.sku,
    record.grid === null ? record.title : record.modelTitle,
    record.description,
    record.cost,
    record.stock,
    record.categorySlug,
    record.imageUrls.join("|"),
    record.suggestedPrice,
    record.brand,
    record.ncm,
    record.origin,
    record.weightGrams,
  ];
  if (gridColumns) {
    const { grid } = record;
    return [...fields, grid?.modelCode ?? "", grid?.color ?? "", grid?.size ?? ""];
  }
  return fields;
}

interface SourcedRecord extends CatalogRecord {
  readonly source: string;
  readonly rowNumber: number;
}

function readCatalogRecords(
  catalogs: readonly DetectedSpreadsheet[],
  listings: ReadonlyMap<string, Listing>,
  categories: readonly CatalogCategory[],
): SourcedRecord[] {
  const sourced: SourcedRecord[] = [];
  for (const catalog of catalogs) {
    const imageHeaders = numberedHeaders(catalog.headers, /^url imagem (\d+)$/);
    for (const row of catalog.rows) {
      const listing = listings.get(row.values.get("sku") ?? "");
      const record = buildRecord(row, { imageHeaders, listing, categories });
      sourced.push({ ...record, source: catalog.source, rowNumber: row.rowNumber });
    }
  }
  return sourced;
}

function writeCsv(
  sourced: readonly SourcedRecord[],
  grids: { readonly gridColumns: boolean; readonly singleSkus: ReadonlySet<string> },
) {
  const { gridColumns } = grids;
  const header = gridColumns ? [...CSV_HEADER, ...PRODUCT_CSV_GRID_COLUMNS] : CSV_HEADER;
  const records = gridColumns
    ? groupCatalogGrids(sourced, grids.singleSkus)
    : sourced.map((record) => ({ ...record, grid: null }));
  const csvRecords: string[] = [header.join(";")];
  const lines: CatalogSourceLine[] = [];
  let csvLine = 2;
  for (const record of records) {
    const csvRecord = recordFields(record, gridColumns).map(quoteCsv).join(";");
    csvRecords.push(csvRecord);
    lines.push({ csvLine, source: record.source, rowNumber: record.rowNumber, sku: record.sku });
    csvLine += 1 + (csvRecord.match(/\n/g)?.length ?? 0);
  }
  return { csv: `${csvRecords.join("\r\n")}\r\n`, lines };
}

/**
 * The supplier's catalog as the product CSV. With `gridColumns`, a product sold in two or more
 * colours or sizes is written as one grid (see {@link groupCatalogGrids}).
 */
export function buildCatalogImport(input: {
  sheets: readonly DetectedSpreadsheet[];
  categories: readonly CatalogCategory[];
  gridColumns?: boolean;
  /** SKUs the supplier sells as products of their own: their rows never become a grid. */
  singleSkus?: ReadonlySet<string>;
}): CatalogImport {
  const catalogs = input.sheets.filter((sheet) => sheet.kind === "supplier-catalog");
  if (catalogs.length === 0) {
    throw validationError(
      "Envie também a planilha de produtos do fornecedor (com SKU, Nome produto, Preço de venda e Estoque)",
    );
  }

  const listings = indexListings(input.sheets.filter((sheet) => sheet.kind === "shopee-listings"));
  const sourced = readCatalogRecords(catalogs, listings, input.categories);
  if (sourced.length === 0) {
    throw validationError("A planilha do fornecedor não contém produtos");
  }

  if (sourced.length > MAX_PRODUCT_CSV_ROWS) {
    throw tooManyProductsError();
  }

  const { csv, lines } = writeCsv(sourced, {
    gridColumns: input.gridColumns === true,
    singleSkus: input.singleSkus ?? new Set(),
  });
  if (new TextEncoder().encode(csv).byteLength > MAX_PRODUCT_CSV_BYTES) {
    throw validationError(
      "Os produtos convertidos passam de 2 MiB. Divida a planilha do fornecedor em partes menores",
    );
  }

  const importedSkus = new Set(sourced.map((entry) => entry.sku));
  return {
    csv,
    productCount: sourced.length,
    enrichedCount: sourced.filter((entry) => entry.enriched).length,
    unmatchedListingSkus: [...listings.keys()].filter((sku) => !importedSkus.has(sku)).toSorted(),
    lines,
  };
}

/** Translates a CSV line from the import preview back to the spreadsheet row it came from. */
export function findSourceLine(
  lines: readonly CatalogSourceLine[],
  csvLine: number,
): CatalogSourceLine | null {
  let found: CatalogSourceLine | null = null;
  for (const line of lines) {
    if (line.csvLine > csvLine) {
      break;
    }
    found = line;
  }
  return found;
}
