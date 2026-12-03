import type { AdminSupplier } from "@sellbridge/database/repositories";
import {
  SUPPLIER_FLAG_REASON_LABELS,
  supplierFlagCountLabel,
} from "@sellbridge/shared/supplier-flags";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AdminPanel } from "@/components/admin-console";
import { ErrorState } from "@/components/feedback/error-state";
import { SupplierApprovalCard } from "@/components/supplier-approval/supplier-approval-card";
import { supplierFlagsQueryOptions } from "@/features/admin-suppliers/supplier-flags.queries";
import { supplierApprovalStateQueryOptions } from "@/features/supplier-approval/approval.queries";
import {
  nothingPending,
  type SupplierPendingState,
} from "@/features/admin-suppliers/supplier-sections";
import { errorMessage } from "@/lib/errors";
import type { SupplierFlagsData } from "./supplier-flags-section";
import { OwnAsaasAccountPanel } from "./own-asaas-account-panel";
import { SupplierPanelInvite } from "./supplier-panel-invite";

/** The active warnings in one short panel; the full list and its actions live in their section. */
function FlagsSummary({ supplierId, data }: { supplierId: string; data: SupplierFlagsData }) {
  if (data.activeCount === 0) {
    return null;
  }
  const active = data.flags.filter((flag) => flag.status === "active");
  return (
    <AdminPanel
      title="Advertências"
      description={supplierFlagCountLabel(data.activeCount)}
      actions={
        <Link
          from="/admin/fornecedores/$supplierId"
          to="/admin/fornecedores/$supplierId"
          params={{ supplierId }}
          search={(previous) => ({ ...previous, secao: "advertencias" as const })}
          className="text-sm font-medium text-brand-text underline-offset-4 hover:underline"
        >
          Ver advertências
        </Link>
      }
    >
      <ul className="space-y-1 text-sm">
        {active.map((flag) => (
          <li key={flag.id}>{SUPPLIER_FLAG_REASON_LABELS[flag.reason]}</li>
        ))}
      </ul>
    </AdminPanel>
  );
}

function FlagsOverview({ supplierId }: { supplierId: string }) {
  const query = useQuery(supplierFlagsQueryOptions(supplierId));
  if (query.isError) {
    return (
      <AdminPanel title="Advertências">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </AdminPanel>
    );
  }
  if (query.data === undefined) {
    return null;
  }
  return <FlagsSummary supplierId={supplierId} data={query.data} />;
}

/** The approval answer as the overview reads it: an error counts as nothing to decide. */
function approvedState(status: string | undefined, isError: boolean): boolean | null {
  if (isError) {
    return true;
  }
  if (status === undefined) {
    return null;
  }
  return status === "approved";
}

/**
 * "Visão geral": only what needs the team now (the sign-up decision, the panel invite, active
 * warnings), or one calm line when nothing does.
 */
export function SupplierOverview({ supplier }: { supplier: AdminSupplier }) {
  const approval = useQuery(supplierApprovalStateQueryOptions(supplier.id));
  const flags = useQuery(supplierFlagsQueryOptions(supplier.id));
  const pending: SupplierPendingState = {
    approved: approvedState(approval.data?.status, approval.isError),
    hasPanel: supplier.organizationId !== null,
    activeFlags: flags.data === undefined ? null : flags.data.activeCount,
  };
  if (nothingPending(pending)) {
    return (
      <>
        <OwnAsaasAccountPanel supplierId={supplier.id} />
        <AdminPanel label="Pendências">
          <p className="text-sm text-muted-foreground">Nada pendente com este fornecedor.</p>
        </AdminPanel>
      </>
    );
  }
  return (
    <>
      <OwnAsaasAccountPanel supplierId={supplier.id} />
      <SupplierApprovalCard supplierId={supplier.id} supplierName={supplier.name} />
      <SupplierPanelInvite supplier={supplier} />
      <FlagsOverview supplierId={supplier.id} />
    </>
  );
}
