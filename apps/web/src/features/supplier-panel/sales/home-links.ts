import type { SupplierOrderTab } from "@sellbridge/shared/supplier-panel-orders-tabs";
import type { SupplierParcelStage } from "@sellbridge/shared/supplier-panel-sales";

/**
 * The Pedidos tab that lists each step of "Seus pedidos". "Separando" spans three tabs (separar,
 * em separação, despachar), so it opens "A fazer"; delivered and returned parcels are closed.
 */
export const PARCEL_STAGE_TABS: Record<SupplierParcelStage, SupplierOrderTab> = {
  accept: "forwarded",
  preparing: "todo",
  shipped: "shipped",
  delivered: "closed",
  returned: "closed",
};

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/u;

/** The month Vendas opens on ("2026-11") from the first day the monthly series gives. */
export function salesMonthOf(monthDate: string): string {
  const month = monthDate.slice(0, 7);
  if (!MONTH_PATTERN.test(month)) {
    throw new Error(`Unexpected month date: ${monthDate}`);
  }
  return month;
}
