/** What the forward form knows of each order item. */
export interface ForwardItem {
  title: string;
  supplierId: string | null;
  supplierName: string | null;
  supplierActive: boolean | null;
  /** Sold from an ad made outside SellBridge that the reseller can tie to a product here. */
  linkable: boolean;
}

/** Marketplaces whose ads made outside SellBridge the reseller ties to a catalog product on the order. */
export function linksProductsOnOrder(marketplace: string | null): boolean {
  return marketplace === "shopee" || marketplace === "mercado_livre";
}

/**
 * Why each item cannot go to a supplier, in the reseller's words, so the form says exactly what
 * stops the forward instead of a generic refusal. Empty when every item can go.
 */
export function forwardBlockers(items: readonly ForwardItem[]): string[] {
  if (items.length === 0) {
    return ["Este pedido chegou sem itens. Fale com o suporte para conferir a venda."];
  }
  return items.flatMap((item) => {
    if (item.supplierId === null && item.linkable) {
      return [
        `“${item.title}” foi vendido por um anúncio criado direto na Shopee. Toque em “Escolher o produto” ao lado do item e diga qual produto do catálogo é este.`,
      ];
    }
    if (item.supplierId === null) {
      return [
        `“${item.title}” não está ligado a um produto do SellBridge: o fornecedor apagou o produto ou o anúncio foi criado fora daqui.`,
      ];
    }
    if (item.supplierActive === false) {
      return [
        `O fornecedor de “${item.title}” (${item.supplierName ?? "sem nome"}) foi desativado e não recebe pedidos.`,
      ];
    }
    return [];
  });
}

/**
 * True when the only blockers are items the reseller can tie to a product on the order itself,
 * so support is just the fallback. An order with no items or a deactivated supplier still needs
 * the team.
 */
export function onlyLinkableBlockers(items: readonly ForwardItem[]): boolean {
  if (items.length === 0) {
    return false;
  }
  return items.every((item) => {
    if (item.supplierId === null) {
      return item.linkable;
    }
    return item.supplierActive !== false;
  });
}
