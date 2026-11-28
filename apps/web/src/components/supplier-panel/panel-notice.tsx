import { getRouteApi, useRouterState } from "@tanstack/react-router";
import { SupplierApprovalBanner } from "@/components/supplier-approval/supplier-approval-banner";
import { ReceivingAccountBanner } from "./receiving-account-banner";
import { StoreClosedBanner } from "./store/store-closed-banner";
import { SupplierOffBanner } from "./supplier-off-banner";

const panelRoute = getRouteApi("/_app/fornecedor/painel");

const RECEIVING_PATH = "/fornecedor/painel/recebimentos";

/**
 * The one banner about the whole account, shown by every panel page right under its header (the
 * page anatomy keeps nothing above the title). Only the most pressing state shows.
 */
export function PanelNotice() {
  const { supplier, approval } = panelRoute.useLoaderData();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // Not approved yet (or refused): resellers see nothing, so this outranks the other banners.
  if (approval !== null && approval.status !== "approved") {
    return <SupplierApprovalBanner approval={approval} />;
  }
  if (supplier === null) {
    return null;
  }
  if (!supplier.active) {
    return <SupplierOffBanner />;
  }
  // A store the supplier closed (holidays, no stock): only a switched-off account outranks it.
  if (supplier.salesClosedAt !== null) {
    return <StoreClosedBanner supplierId={supplier.id} />;
  }
  // Recebimentos is where the account is fixed: the banner would only repeat it there.
  if (!supplier.receivingRuleMet && pathname !== RECEIVING_PATH) {
    return <ReceivingAccountBanner />;
  }
  return null;
}
