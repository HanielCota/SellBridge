import type { ProductFiscal, ProductUnit } from "@sellbridge/shared/product-fiscal";
import { marketplaceError } from "../errors.ts";

export type ShopeeProductFiscal = Pick<ProductFiscal, "ncm" | "origin" | "unit" | "cest">;

/**
 * add_item's `tax_info.measure_unit` takes only its own list (AMPOLA … VIDRO, v2.product.add_item):
 * the panel's PAR, MT and LT are spelled PARES, M and LITRO there.
 */
export const SHOPEE_MEASURE_UNITS: Readonly<Record<ProductUnit, string>> = {
  UN: "UN",
  PAR: "PARES",
  KIT: "KIT",
  CX: "CX",
  PC: "PC",
  CJ: "CJ",
  MT: "M",
  KG: "KG",
  LT: "LITRO",
};

// add_item takes "00" for a product without NCM or CEST; leaving the CEST out gets the listing
// refused with "Please upload the corresponding CEST of NCM".
const ABSENT_CODE = "00";

function codeOrAbsent(code: string | null): string {
  if (code === null || code.trim() === "") {
    return ABSENT_CODE;
  }

  return code.trim();
}

function missingFiscalData(fiscal: ShopeeProductFiscal): string[] {
  return [
    ...(fiscal.origin === null ? ["a origem"] : []),
    ...(fiscal.unit === null ? ["a unidade"] : []),
  ];
}

/**
 * The BR tax block of add_item, or undefined for a product without fiscal data. Shopee refuses a
 * partial block ("all BR tax field should be empty or be filled at same time"): NCM and CEST go
 * as "00" when absent, and a missing origin or unit stops the publication for the supplier.
 */
export function shopeeTaxInfo(fiscal: ShopeeProductFiscal | undefined) {
  if (fiscal === undefined || Object.values(fiscal).every((value) => value === null)) {
    return undefined;
  }

  if (fiscal.origin === null || fiscal.unit === null) {
    const missing = missingFiscalData(fiscal);
    const verb = missing.length === 1 ? "Falta" : "Faltam";
    throw marketplaceError(
      `${verb} ${missing.join(" e ")} do produto nos dados fiscais do cadastro do fornecedor.`,
      { retryable: false, fixedBy: "supplier" },
    );
  }

  return {
    ncm: codeOrAbsent(fiscal.ncm),
    origin: String(fiscal.origin),
    measure_unit: SHOPEE_MEASURE_UNITS[fiscal.unit],
    cest: codeOrAbsent(fiscal.cest),
  };
}
