import type { BrandErrors } from "./brand-form-values";

/** The tabs of the brand page: what resellers see and the orders, then the invoice data. */
export const BRAND_SECTIONS = ["marca", "nota-fiscal"] as const;
export type BrandSection = (typeof BRAND_SECTIONS)[number];

/** The tab an address asks for (`?secao=`); anything else opens the brand tab. */
export function brandSectionOf(value: unknown): BrandSection {
  return value === "nota-fiscal" ? "nota-fiscal" : "marca";
}

function isInvoiceField(field: string): boolean {
  return field.startsWith("fiscal");
}

/** How many fields of each tab show an error, so a tab out of sight still says it needs a look. */
export function errorCountsBySection(errors: BrandErrors): Record<BrandSection, number> {
  const fields = Object.keys(errors);
  const invoice = fields.filter(isInvoiceField).length;
  return { marca: fields.length - invoice, "nota-fiscal": invoice };
}
