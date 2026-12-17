type CatalogKind = "seller" | "supplier" | null | undefined;

/**
 * Who issues an order's Shopee label: the reseller only when they ship it themselves ("Seu
 * envio"), the supplier when a supplier ships any of it (Shopee issues one label per order, and
 * issuing it can schedule the pickup). An order not sent yet with a supplier's item, or an item
 * not linked, waits for the forward form, which brings its own label step.
 */
export type ShopeeLabelMaker = "reseller" | "supplier" | "not_forwarded";

export const SUPPLIER_MAKES_LABEL_MESSAGE =
  "O fornecedor gera a etiqueta da Shopee deste pedido, no painel dele.";

export function shopeeLabelMaker(order: {
  readonly items: readonly { readonly catalogKind: CatalogKind }[];
  readonly shipments: readonly { readonly catalogKind: CatalogKind }[];
}): ShopeeLabelMaker {
  if (order.shipments.length > 0) {
    const supplierShips = order.shipments.some((shipment) => shipment.catalogKind !== "seller");
    return supplierShips ? "supplier" : "reseller";
  }
  const ownItemsOnly =
    order.items.length > 0 && order.items.every((item) => item.catalogKind === "seller");
  return ownItemsOnly ? "reseller" : "not_forwarded";
}

/**
 * An order not sent yet with an item of a supplier's catalog: its Shopee label is the supplier's
 * too, so the forward form does not issue it for the reseller.
 */
export function hasSupplierItem(items: readonly { readonly catalogKind: CatalogKind }[]): boolean {
  return items.some((item) => item.catalogKind === "supplier");
}
