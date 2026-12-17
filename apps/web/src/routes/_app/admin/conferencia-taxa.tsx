import { resolveReportPeriod } from "@sellbridge/shared/report-period";
import {
  optionalParameter,
  reportPeriodSearchSchema,
  type ReportPeriodSearch,
} from "@sellbridge/shared/schemas";
import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { z } from "zod";
import { AdminPage, AdminTabs, type AdminBack, type AdminTab } from "@/components/admin-console";
import {
  FeeCheckStats,
  ParcelsPanel,
  SuppliersPanel,
} from "@/components/admin-platform-fee/fee-check-panels";
import {
  FreeLimitPanel,
  RevenueStats,
  SalesStats,
  SubscribersPanel,
} from "@/components/admin-platform-fee/revenue-panels";
import { FilterPanel, ListToolbar, type FilterSelection } from "@/components/data/list-toolbar";
import { PeriodControls } from "@/components/report-kit/period-controls";
import { Button } from "@/components/ui/button";
import {
  feeCheckSummaryQueryOptions,
  platformRevenueQueryOptions,
} from "@/features/admin-platform-fee/fee-check.queries";
import type { FeeCheckSummary } from "@/features/admin-platform-fee/fee-check-view";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";

const ALL_SUPPLIERS = "todos";
const PAGE_TITLE = "Receita do SellBridge";

const feeCheckSearchSchema = reportPeriodSearchSchema.extend({
  vista: optionalParameter(z.enum(["taxa"])),
  fornecedor: optionalParameter(z.uuid()),
  problemas: optionalParameter(z.boolean()),
});
type FeeCheckSearch = z.infer<typeof feeCheckSearchSchema>;
type RevenueView = "receita" | "taxa";

const VIEW_DESCRIPTIONS: Readonly<Record<RevenueView, string>> = {
  receita:
    "O que entrou na conta do SellBridge no Asaas (os planos dos revendedores e os 4% dos pagamentos a fornecedores), quanto as revendedoras venderam, quem assina e quem está perto de precisar de um plano.",
  taxa: "Os 4% de cada pagamento a fornecedor, conferidos de hora em hora com o que chegou na conta do SellBridge no Asaas.",
};

/** Only the period's params: another month keeps the supplier but reloads the totals. */
function periodSearchOf(search: ReportPeriodSearch): ReportPeriodSearch {
  return { mes: search.mes, de: search.de, ate: search.ate };
}

/** A chosen supplier always opens the 4% view, where its parcels live. */
function viewOf(search: FeeCheckSearch): RevenueView {
  return search.vista === "taxa" || search.fornecedor !== undefined ? "taxa" : "receita";
}

/** What SellBridge earned (the 4% and the plans) and who subscribes: money, so admins only. */
export const Route = createFileRoute("/_app/admin/conferencia-taxa")({
  validateSearch: feeCheckSearchSchema,
  beforeLoad: ({ context }) => {
    if (!hasStaffPermission(context.session.user.role, "settings.manage")) {
      throw redirect({ to: "/admin/chamados" });
    }
  },
  loaderDeps: ({ search }) => periodSearchOf(search),
  loader: async ({ context, deps }) => {
    await Promise.all([
      prefetchOnServer(context.queryClient, feeCheckSummaryQueryOptions(deps)),
      prefetchOnServer(context.queryClient, platformRevenueQueryOptions(deps)),
    ]);
  },
  head: () => ({ meta: [{ title: `${PAGE_TITLE} (equipe) | SellBridge` }] }),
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

function RevenueBody({
  summary,
  period,
}: {
  summary: FeeCheckSummary;
  period: ReportPeriodSearch;
}) {
  const query = useQuery(platformRevenueQueryOptions(period));
  if (query.isPending) {
    return <output className="block">Carregando a receita…</output>;
  }
  if (query.isError) {
    return <LoadError error={query.error} onRetry={() => void query.refetch()} />;
  }
  return (
    <>
      <RevenueStats revenue={query.data} feeTotals={summary.totals} />
      <SalesStats sales={query.data.sales} />
      <SubscribersPanel subscribers={query.data.subscribers} />
      <FreeLimitPanel nearFreeLimit={query.data.nearFreeLimit} />
    </>
  );
}

function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <output>{errorMessage(error)}</output>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Tentar de novo
      </Button>
    </div>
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
    search: { ...periodSearchOf(search), vista: "taxa" },
  };
}

function viewTabs(summary: FeeCheckSummary | undefined, period: ReportPeriodSearch): AdminTab[] {
  return [
    {
      key: "receita",
      label: "Receita e assinantes",
      link: { to: "/admin/conferencia-taxa", search: period },
    },
    {
      key: "taxa",
      label: "Taxa de 4%",
      link: { to: "/admin/conferencia-taxa", search: { ...period, vista: "taxa" } },
      ...(summary === undefined ? {} : { count: summary.totals.problemCount }),
    },
  ];
}

/** `back` and `tabs` are left out, not undefined, when the page does not show them. */
function headPropsOf(
  back: AdminBack | undefined,
  tabs: ReactNode,
): { back?: AdminBack; tabs?: ReactNode } {
  if (back !== undefined) {
    return { back };
  }
  return { tabs };
}

function pageTitle(summary: FeeCheckSummary | undefined, search: FeeCheckSearch): string {
  const supplier = summary?.suppliers.find((item) => item.supplierId === search.fornecedor);
  return supplier === undefined ? PAGE_TITLE : `Taxa de 4% · ${supplier.supplierName}`;
}

/**
 * SellBridge's own money in the period: what the plans and the 4% brought in, who subscribes and
 * who is about to need a plan; and, per supplier and per paid parcel, whether the 4% arrived.
 */
function FeeCheckPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  // The clock of the page's first render: "today" for a partial month and the future-month cap.
  const [now] = useState(() => new Date());
  const periodSearch = periodSearchOf(search);
  const period = resolveReportPeriod(periodSearch, now);
  const query = useQuery(feeCheckSummaryQueryOptions(periodSearch));
  const view = viewOf(search);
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
  const tabs = (
    <AdminTabs label="Partes da receita" tabs={viewTabs(query.data, periodSearch)} current={view} />
  );
  return (
    <AdminPage
      title={pageTitle(query.data, search)}
      description={VIEW_DESCRIPTIONS[view]}
      {...headPropsOf(backOf(query.data, search), tabs)}
    >
      <ListToolbar>
        <PeriodControls period={period} onChange={onPeriodChange} />
        {view === "taxa" ? (
          <FeeCheckFilters summary={query.data} search={search} onApply={onFilters} />
        ) : null}
      </ListToolbar>
      {query.isPending ? <output className="block">Carregando…</output> : null}
      {query.isError ? (
        <LoadError error={query.error} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data !== undefined && view === "receita" ? (
        <RevenueBody summary={query.data} period={periodSearch} />
      ) : null}
      {query.data !== undefined && view === "taxa" ? (
        <FeeCheckBody summary={query.data} search={search} period={periodSearch} />
      ) : null}
    </AdminPage>
  );
}
