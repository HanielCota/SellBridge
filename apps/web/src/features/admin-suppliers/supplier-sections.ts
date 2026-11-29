import { adminSupplierSearchSchema, withFallback } from "@sellbridge/shared/schemas";
import type { AdminSupplierSearch } from "@sellbridge/shared/schemas";
import { z } from "zod";

/** The supplier record's sections, in tab order; each one does a single job. */
export const SUPPLIER_SECTIONS = [
  "geral",
  "produtos",
  "revendedores",
  "avaliacoes",
  "advertencias",
  "dados",
] as const;
export type SupplierSection = (typeof SUPPLIER_SECTIONS)[number];

/**
 * The record's address: the product list's own search plus `?secao=`. A missing or unknown
 * section opens "Visão geral".
 */
export const supplierRecordSearchSchema = adminSupplierSearchSchema.extend({
  secao: withFallback(z.enum(SUPPLIER_SECTIONS).default("geral"), "geral"),
});
export type SupplierRecordSearch = z.infer<typeof supplierRecordSearchSchema>;

/** Only what the product list reads, so switching sections keeps the product query's cache. */
export function productSearchOf(search: SupplierRecordSearch): AdminSupplierSearch {
  return { query: search.query, page: search.page, pageSize: search.pageSize };
}

/** What the overview knows of each thing that may need the team; `null` while still loading. */
export interface SupplierPendingState {
  approved: boolean | null;
  hasPanel: boolean;
  activeFlags: number | null;
}

/**
 * Whether the overview has nothing to show: known approved, with its panel and no active
 * warning. Still unknown is not "nothing", so the calm line never flashes before a card.
 */
export function nothingPending(state: SupplierPendingState): boolean {
  return state.approved === true && state.hasPanel && state.activeFlags === 0;
}
