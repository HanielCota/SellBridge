import type { SupplierAttentionTarget } from "@sellbridge/shared/supplier-panel-attention";
import { useQuery } from "@tanstack/react-query";
import { AttentionList } from "@/components/reports/attention-panel";
import { attentionCountsQueryOptions } from "@/features/navigation/navigation.queries";
import type { SupplierHomeData } from "@/features/supplier-panel/home/home-types";
import type { SupplierSalesData } from "@/features/supplier-panel/sales/sales.queries";
import { buildSupplierAttention } from "@/features/supplier-panel/sales/supplier-attention";
import { useTabProfileLink } from "@/lib/tab-profile";

/**
 * The reseller's "Precisa de você" with what only the supplier can fix (item 38): the accepts,
 * the stopped notes, the stock, the rejected products and a support reply. It stands in for the old task list,
 * whose rows now live on Pedidos and Produtos.
 */
export function SupplierAttentionPanel({
  home,
  runningOut,
  hrefFor,
}: {
  home: SupplierHomeData | undefined;
  runningOut: SupplierSalesData["runningOut"];
  hrefFor: (target: SupplierAttentionTarget) => string;
}) {
  const counts = useQuery(attentionCountsQueryOptions());
  const profileLink = useTabProfileLink();
  // The accepts and the catalog fixes already sit in the home list right above; listing them
  // again here said the same thing twice.
  const items = buildSupplierAttention(
    {
      ordersToAccept: 0,
      firstAccept: null,
      stoppedInvoices: home?.stoppedInvoices ?? 0,
      onBehalfInvoiceOff: home?.onBehalfInvoiceOff ?? false,
      directInvoiceUnconfirmed: home?.directInvoiceUnconfirmed ?? false,
      runningOut,
      catalog: [],
      unreadSupportReplies: counts.data?.unreadSupportReplies ?? 0,
    },
    hrefFor,
    profileLink("/suporte"),
  );
  // With nothing left beyond the list above, the card goes away instead of saying "all clear".
  if (items.length === 0) {
    return null;
  }
  return (
    <AttentionList
      items={items}
      allClearDescription="Nenhum pedido para aceitar, produto sem estoque ou para corrigir."
    />
  );
}
