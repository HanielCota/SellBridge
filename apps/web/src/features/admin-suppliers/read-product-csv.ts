import { validationError } from "@sellbridge/shared/errors";
import { MAX_PRODUCT_CSV_BYTES } from "@sellbridge/shared/schemas";
import { decodeImportText } from "@sellbridge/shared/supplier-panel-import-decode";

/**
 * The CSV's text as the supplier panel reads it. Excel on Windows saves "CSV" in Windows-1252,
 * and `File.text()` reads only UTF-8: "Açúcar" was saved as "A��car" with no warning.
 *
 * @throws {AppError} When the file is larger than `MAX_PRODUCT_CSV_BYTES`.
 */
export async function readProductCsvFile(file: File): Promise<string> {
  if (file.size > MAX_PRODUCT_CSV_BYTES) {
    throw validationError("O arquivo CSV deve ter no máximo 2 MiB");
  }
  return decodeImportText(new Uint8Array(await file.arrayBuffer())).text;
}
