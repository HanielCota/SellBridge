import type {
  SupplierAttentionTarget,
  SupplierOrderFilter,
} from "@sellbridge/shared/supplier-panel-attention";

/** Where each item of the home list is fixed, as a plain path under the panel's routes. */
export const SUPPLIER_PANEL_BASE_PATH = "/fornecedor/painel";

/** The id of "Como sai a nota" on the brand page, so a link lands on it. */
export const INVOICE_SETUP_ANCHOR = "como-sai-a-nota";

/**
 * The Pedidos tab each filter opens (`SUPPLIER_ORDER_TABS` of the orders area): what waits for
 * the accept lands on "Aceitar", a stopped note on "Com problema", the rest on "A fazer", which
 * lists every open parcel.
 */
const ORDER_TABS: Record<SupplierOrderFilter, string> = {
  accept_overdue: "forwarded",
  accept_soon: "forwarded",
  delivery_failed: "forwarded",
  dispatch_overdue: "todo",
  dispatch_soon: "todo",
  invoice_stopped: "problem",
};

function withSearch(path: string, search: Record<string, string>): string {
  return `${path}?${new URLSearchParams(search).toString()}`;
}

export function supplierAttentionHref(
  target: SupplierAttentionTarget,
  basePath: string = SUPPLIER_PANEL_BASE_PATH,
): string {
  // "Como sai a nota" lives on the invoice tab of Marca, not the brand tab it opens on.
  if (target.area === "invoice_setup") {
    return `${withSearch(`${basePath}/marca`, { secao: "nota-fiscal" })}#${INVOICE_SETUP_ANCHOR}`;
  }
  if (target.area === "performance") {
    return withSearch(`${basePath}/desempenho`, { metric: target.metric });
  }
  // Stock is a field of the product form: one product opens on it, several stay on the list.
  if (target.area === "stock") {
    if (target.productId === undefined) {
      return `${basePath}/produtos`;
    }
    return withSearch(`${basePath}/produtos`, { product: target.productId, field: "stock" });
  }
  if (target.area === "catalog") {
    const product = target.productId === undefined ? {} : { product: target.productId };
    const field = target.field === undefined ? {} : { field: target.field };
    return withSearch(`${basePath}/produtos`, { status: target.filter, ...product, ...field });
  }
  // The Pedidos list opens a parcel in a panel over the list, so a single parcel lands on its tab.
  return withSearch(`${basePath}/pedidos`, { tab: ORDER_TABS[target.filter] });
}
