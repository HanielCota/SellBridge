import { useQuery } from "@tanstack/react-query";
import { AdminPage, type AdminBack } from "@/components/admin-console";
import { ErrorState } from "@/components/feedback/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { supplierFlagsQueryOptions } from "@/features/admin-suppliers/supplier-flags.queries";
import { errorMessage } from "@/lib/errors";
import { SupplierFlagsPanel } from "./supplier-flags-section";

const ADMIN_BACK: AdminBack = { to: "/admin/fornecedores", label: "Fornecedores" };
const TEAM_BACK: AdminBack = { to: "/admin/chamados", label: "Chamados" };

/**
 * The team's flags page (coordinator decision (a)): open to agents and supervisors, who cannot
 * open the full supplier record. Shows the supplier's name and its flags, nothing else.
 */
export function SupplierFlagsPage({
  supplierId,
  viewerIsAdmin,
}: {
  supplierId: string;
  /** Admins go back to the supplier list; the rest of the team to the ticket inbox. */
  viewerIsAdmin: boolean;
}) {
  const query = useQuery(supplierFlagsQueryOptions(supplierId));
  const back = viewerIsAdmin ? ADMIN_BACK : TEAM_BACK;
  if (query.isPending) {
    return (
      <AdminPage back={back} title="Advertências do fornecedor">
        <Skeleton className="h-64 rounded-2xl" aria-label="Carregando advertências" />
      </AdminPage>
    );
  }
  if (query.isError) {
    return (
      <AdminPage back={back} title="Advertências do fornecedor">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </AdminPage>
    );
  }
  return (
    <AdminPage back={back} title={query.data.supplierName} description="Advertências do fornecedor">
      <SupplierFlagsPanel supplierId={supplierId} data={query.data} />
    </AdminPage>
  );
}
