import { formatCents } from "@sellbridge/shared/money";
import type { FeeCheckTotals } from "@sellbridge/shared/platform-fee-check";
import type { ReportPeriodSearch } from "@sellbridge/shared/schemas";
import { useInfiniteQuery } from "@tanstack/react-query";
import { AdminPanel, AdminStats, type AdminStat } from "@/components/admin-console";
import { Button } from "@/components/ui/button";
import { feeCheckParcelsQueryOptions } from "@/features/admin-platform-fee/fee-check.queries";
import type { SupplierFeeCheck } from "@/features/admin-platform-fee/fee-check-view";
import { errorMessage } from "@/lib/errors";
import { ParcelFeeTable } from "./parcel-fee-table";
import { SupplierFeeTable } from "./supplier-fee-table";

function parcelsWord(count: number): string {
  return count === 1 ? "1 parcela" : `${count} parcelas`;
}

/** The period's four numbers: expected, already in the wallet, on its way and missing. */
export function FeeCheckStats({ totals }: { totals: FeeCheckTotals }) {
  const stats: AdminStat[] = [
    {
      key: "expected",
      label: "Taxa esperada",
      value: formatCents(totals.expectedFeeCents),
      hint: `4% de ${formatCents(totals.soldCents)} vendidos`,
    },
    {
      key: "received",
      label: "Recebida",
      value: formatCents(totals.receivedFeeCents),
      hint: "Já na conta do SellBridge no Asaas",
    },
    {
      key: "awaiting",
      label: "A receber",
      value: formatCents(totals.awaitingFeeCents),
      hint: "No cartão, o Asaas credita cerca de 30 dias depois",
    },
    {
      key: "missing",
      label: "Faltando",
      value: formatCents(totals.missingFeeCents),
      hint:
        totals.problemCount > 0
          ? `${parcelsWord(totals.problemCount)} com problema`
          : "Nenhuma parcela com problema",
      tone: totals.missingFeeCents > 0 ? "danger" : "neutral",
    },
  ];
  return <AdminStats stats={stats} label="Totais da taxa no período" />;
}

export function SuppliersPanel({
  suppliers,
  period,
}: {
  suppliers: readonly SupplierFeeCheck[];
  period: ReportPeriodSearch;
}) {
  return (
    <AdminPanel
      title="Fornecedores"
      count={suppliers.length}
      description="Os com problema aparecem primeiro. Abra um fornecedor para ver cada parcela."
      flush={suppliers.length > 0}
    >
      {suppliers.length === 0 ? (
        <p>Nenhum pagamento a fornecedor pelo Asaas neste período.</p>
      ) : (
        <SupplierFeeTable suppliers={suppliers} period={period} />
      )}
    </AdminPanel>
  );
}

function ParcelsBody({
  query,
  supplierName,
  onlyProblems,
}: {
  query: ReturnType<typeof useParcels>;
  supplierName: string;
  onlyProblems: boolean;
}) {
  if (query.isPending) {
    return <output className="block">Carregando parcelas…</output>;
  }
  if (query.isError) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <output>{errorMessage(query.error)}</output>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
          Tentar de novo
        </Button>
      </div>
    );
  }
  const parcels = query.data.pages.flatMap((page) => page.lines);
  if (parcels.length === 0) {
    return (
      <p>
        {onlyProblems
          ? "Nenhuma parcela com problema neste período."
          : "Nenhuma parcela paga neste período."}
      </p>
    );
  }
  return <ParcelFeeTable parcels={parcels} supplierName={supplierName} />;
}

function useParcels(period: ReportPeriodSearch, supplierId: string, onlyProblems: boolean) {
  return useInfiniteQuery(feeCheckParcelsQueryOptions(period, supplierId, onlyProblems));
}

/** The chosen supplier's paid parcels, 50 at a time. */
export function ParcelsPanel({
  supplier,
  period,
  onlyProblems,
}: {
  supplier: SupplierFeeCheck;
  period: ReportPeriodSearch;
  onlyProblems: boolean;
}) {
  const query = useParcels(period, supplier.supplierId, onlyProblems);
  const hasRows = (query.data?.pages[0]?.lines.length ?? 0) > 0;
  return (
    <AdminPanel
      title={onlyProblems ? "Parcelas com problema" : "Parcelas pagas"}
      description="A taxa de cada pagamento, conferida com o que o Asaas mostra na conta do SellBridge."
      flush={hasRows}
    >
      <ParcelsBody query={query} supplierName={supplier.supplierName} onlyProblems={onlyProblems} />
      {query.hasNextPage ? (
        <div className="flex justify-center p-4">
          <Button
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? "Carregando…" : "Carregar mais parcelas"}
          </Button>
        </div>
      ) : null}
    </AdminPanel>
  );
}
