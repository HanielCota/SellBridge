import { resolveReportPeriod } from "@sellbridge/shared/report-period";
import {
  optionalParameter,
  reportPeriodSearchSchema,
  type ReportPeriodSearch,
} from "@sellbridge/shared/schemas";
import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { AdminPage, type AdminBack } from "@/components/admin-console";
import {
  FeeCheckStats,
  ParcelsPanel,
  SuppliersPanel,
} from "@/components/admin-platform-fee/fee-check-panels";
import { FilterPanel, ListToolbar, type FilterSelection } from "@/components/data/list-toolbar";
import { PeriodControls } from "@/components/report-kit/period-controls";
import { Button } from "@/components/ui/button";
import { feeCheckSummaryQueryOptions } from "@/features/admin-platform-fee/fee-check.queries";
import type { FeeCheckSummary } from "@/features/admin-platform-fee/fee-check-view";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";

const ALL_SUPPLIERS = "todos";

const feeCheckSearchSchema = reportPeriodSearchSchema.extend({
  fornecedor: optionalParameter(z.uuid()),
  problemas: optionalParameter(z.boolean()),
});
type FeeCheckSearch = z.infer<typeof feeCheckSearchSchema>;

/** Only the period's params: another month keeps the supplier but reloads the totals. */
function periodSearchOf(search: ReportPeriodSearch): ReportPeriodSearch {
  return { mes: search.mes, de: search.de, ate: search.ate };
}

/** Whether SellBridge's 4% reached its Asaas wallet: money, so admins only. */
export const Route = createFileRoute("/_app/admin/conferencia-taxa")({
  validateSearch: feeCheckSearchSchema,
  beforeLoad: ({ context }) => {
    if (!hasStaffPermission(context.session.user.role, "settings.manage")) {
      throw redirect({ to: "/admin/chamados" });
    }
  },
  loaderDeps: ({ search }) => periodSearchOf(search),
  loader: ({ context, deps }) =>
    prefetchOnServer(context.queryClient, feeCheckSummaryQueryOptions(deps)),
  head: () => ({ meta: [{ title: "Conferência da taxa (equipe) | SellBridge" }] }),
  component: FeeCheckPage,
});

function FeeCheckFilters({
  summary,
  search,
  onApply,
}: {
  summary: FeeCheckSummary | undefined;
  search: FeeCheckSearch;
  onApply: (selection: FilterSelection) => void;
}) {
  const supplierOptions = [
    { value: ALL_SUPPLIERS, label: "Todos os fornecedores" },
    ...(summary?.suppliers ?? []).map((supplier) => ({
      value: supplier.supplierId,
      label: supplier.supplierName,
    })),
  ];
  return (
    <FilterPanel
      groups={[
        {
          key: "fornecedor",
          label: "Fornecedor",
          options: supplierOptions,
          value: search.fornecedor ?? ALL_SUPPLIERS,
          defaultValue: ALL_SUPPLIERS,
          asDropdown: true,
        },
      ]}
      toggles={[
        { key: "problemas", label: "Só parcelas com problema", checked: search.problemas === true },
      ]}
      onApply={onApply}
    />
  );
}

function FeeCheckBody({
  summary,
  search,
  period,
}: {
  summary: FeeCheckSummary;
  search: FeeCheckSearch;
  period: ReportPeriodSearch;
}) {
  const supplier = summary.suppliers.find((item) => item.supplierId === search.fornecedor);
  if (supplier === undefined) {
    return (
      <>
        <FeeCheckStats totals={summary.totals} />
        <SuppliersPanel suppliers={summary.suppliers} period={period} />
      </>
    );
  }
  return (
    <>
      <FeeCheckStats totals={supplier.totals} />
      <ParcelsPanel supplier={supplier} period={period} onlyProblems={search.problemas === true} />
    </>
  );
}

function backOf(
  summary: FeeCheckSummary | undefined,
  search: FeeCheckSearch,
): AdminBack | undefined {
  const chosen = summary?.suppliers.some((item) => item.supplierId === search.fornecedor);
  if (chosen !== true) {
    return undefined;
  }
  return {
    to: "/admin/conferencia-taxa",
    label: "Todos os fornecedores",
    search: periodSearchOf(search),
  };
}

/** `back` is left out, not undefined, when the page lists every supplier. */
function backPropOf(back: AdminBack | undefined): { back?: AdminBack } {
  return back === undefined ? {} : { back };
}

function pageTitle(summary: FeeCheckSummary | undefined, search: FeeCheckSearch): string {
  const supplier = summary?.suppliers.find((item) => item.supplierId === search.fornecedor);
  return supplier === undefined
    ? "Conferência da taxa"
    : `Conferência da taxa · ${supplier.supplierName}`;
}

/**
 * For each supplier and each paid parcel: what the reseller paid, the 4% SellBridge expected and
 * what reached its Asaas wallet, read by the hourly check.
 */
function FeeCheckPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  // The clock of the page's first render: "today" for a partial month and the future-month cap.
  const [now] = useState(() => new Date());
  const periodSearch = periodSearchOf(search);
  const period = resolveReportPeriod(periodSearch, now);
  const query = useQuery(feeCheckSummaryQueryOptions(periodSearch));
  const onPeriodChange = (next: ReportPeriodSearch) =>
    void navigate({
      search: (previous) => ({ ...previous, ...periodSearchOf(next) }),
      replace: true,
    });
  const onFilters = (selection: FilterSelection) => {
    const chosen = selection.groups.fornecedor;
    void navigate({
      search: (previous) => ({
        ...previous,
        fornecedor: chosen === undefined || chosen === ALL_SUPPLIERS ? undefined : chosen,
        problemas: selection.toggles.problemas === true ? true : undefined,
      }),
    });
  };
  return (
    <AdminPage
      title={pageTitle(query.data, search)}
      description="Os 4% de cada pagamento a fornecedor, conferidos de hora em hora com o que chegou na conta do SellBridge no Asaas."
      {...backPropOf(backOf(query.data, search))}
    >
      <ListToolbar>
        <PeriodControls period={period} onChange={onPeriodChange} />
        <FeeCheckFilters summary={query.data} search={search} onApply={onFilters} />
      </ListToolbar>
      {query.isPending ? <output className="block">Carregando a conferência…</output> : null}
      {query.isError ? (
        <div className="flex flex-wrap items-center gap-3">
          <output>{errorMessage(query.error)}</output>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            Tentar de novo
          </Button>
        </div>
      ) : null}
      {query.data === undefined ? null : (
        <FeeCheckBody summary={query.data} search={search} period={periodSearch} />
      )}
    </AdminPage>
  );
}
