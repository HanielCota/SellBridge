import { z } from "zod";
import { adminConfirmProductCsvSchema, MAX_PRODUCT_CSV_BYTES } from "../schemas/admin-suppliers.ts";
import { freeText } from "../schemas/common.ts";
import type { ZerosRestored } from "./product-csv.ts";
import type { ImportRowIssues } from "./supplier-panel-import-issues.ts";

/**
 * Inputs of the supplier import server functions and the preview they answer with. Browser
 * safe: the screen imports these types and limits; the file itself is read on the server.
 */

/** A 2 MiB file in base64, four characters for every three bytes. */
const MAX_BASE64_LENGTH = Math.ceil(MAX_PRODUCT_CSV_BYTES / 3) * 4;
export const SUPPLIER_IMPORT_ACCEPT = ".csv,.txt,.tsv,.xlsx";

const supplierIdSchema = z.uuid("Fornecedor inválido");

export const supplierImportSupplierSchema = z.object({ supplierId: supplierIdSchema });

export const supplierImportPreviewSchema = z.object({
  supplierId: supplierIdSchema,
  fileName: freeText().trim().min(1).max(255),
  fileBase64: z
    .string()
    .min(1, "Escolha um arquivo")
    .max(MAX_BASE64_LENGTH, "O arquivo passa de 2 MB; divida a planilha em partes menores")
    .regex(/^[A-Za-z0-9+/]*={0,2}$/, "Não foi possível ler o arquivo; escolha de novo"),
});
export type SupplierImportPreviewInput = z.infer<typeof supplierImportPreviewSchema>;

/** The valid rows the preview prepared, and its token: the catalog must not change in between. */
export const supplierImportConfirmSchema = adminConfirmProductCsvSchema.extend({
  supplierId: supplierIdSchema,
});
export type SupplierImportConfirmInput = z.infer<typeof supplierImportConfirmSchema>;

export interface SupplierImportFileInfo {
  readonly format: "csv" | "xlsx";
  /** "UTF-8", "Windows (padrão do Excel)"…; null for .xlsx. */
  readonly encodingLabel: string | null;
  /** "ponto e vírgula", "vírgula" or "tabulação"; null for .xlsx. */
  readonly delimiterLabel: string | null;
}

/** A valid row whose cost is above its own suggested price: it imports, with a warning. */
export interface ImportPriceWarning {
  readonly line: number;
  readonly sku: string;
  readonly costCents: number;
  readonly suggestedPriceCents: number;
}

export interface SupplierImportPreview {
  readonly file: SupplierImportFileInfo;
  readonly totalRows: number;
  readonly validRows: number;
  readonly failedRows: number;
  /** Of the valid rows: new SKUs and SKUs the supplier already has. */
  readonly created: number;
  readonly updated: number;
  /** Of the valid rows: descriptions that came with emojis and are stored without them. */
  readonly emojisRemoved: number;
  /** Of the valid rows: codes whose stock was lowered to the most a product may hold. */
  readonly stockCapped: readonly string[];
  /** Of the valid rows: NCM, CEST and GTIN codes that got back the leading zeros a spreadsheet dropped. */
  readonly zerosRestored: ZerosRestored;
  readonly issues: readonly ImportRowIssues[];
  readonly priceWarnings: readonly ImportPriceWarning[];
  /** Of the valid rows: products with colours and sizes the import creates or grows. */
  readonly grids: number;
  /** How many colour and size combinations those grids bring. */
  readonly gridCombinations: number;
  /** What the supplier should know but need not fix, by spreadsheet row. */
  readonly notices: readonly { readonly line: number; readonly message: string }[];
  /** Only the failed rows plus an "erro" column; empty when nothing failed. */
  readonly failedRowsCsv: string;
  /** What confirming imports (only the valid rows), or null when there is none. */
  readonly confirmation: { readonly content: string; readonly previewToken: string } | null;
}

export interface SupplierImportResult {
  readonly created: number;
  readonly updated: number;
  readonly pausedTargets: number;
  readonly synchronizationQueued: boolean;
}
