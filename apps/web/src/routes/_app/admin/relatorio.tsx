import { reportPeriodSearchOf, resolveReportPeriod } from "@sellbridge/shared/report-period";
import { reportPeriodSearchSchema, type ReportPeriodSearch } from "@sellbridge/shared/schemas";
import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo, useState } from "react";
import type { DownloadOption } from "@/components/report-kit/download-menu";
import { AdminPage } from "@/components/admin-console";
import { AdminReportBody } from "@/components/admin-report/admin-report-body";
import { QueueNowStrip } from "@/components/admin-report/queue-now-strip";
import { ListToolbar } from "@/components/data/list-toolbar";
import {
  MonthlyReportContent,
  MonthlyReportControls,
  ReportPrintMark,
  type ReportQueryState,
} from "@/components/report-kit/monthly-report-page";
import { reportHeadingLine } from "@/features/admin-report/admin-report-heading";
import { adminExportHref } from "@/features/admin-report/admin-download-links";
import { adminReportQueryOptions } from "@/features/admin-report/admin-report.queries";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";
import { useTabProfileLink } from "@/lib/tab-profile";

/** The month of the support and the team, for the coordination: same access as "Desempenho". */
export const Route = createFileRoute("/_app/admin/relatorio")({
  validateSearch: reportPeriodSearchSchema,
  beforeLoad: ({ context }) => {
    if (!hasStaffPermission(context.session.user.role, "support.metrics")) {
      throw redirect({ to: "/admin/chamados" });
    }
  },
  loaderDeps: ({ search }) => periodSearchOf(search),
  loader: ({ context, deps: search }) =>
    prefetchOnServer(context.queryClient, adminReportQueryOptions(search)),
  head: () => ({ meta: [{ title: "Relatório do suporte | SellBridge" }] }),
  component: AdminReportPage,
});

/** Only the report's own params: another month replaces `mes`, `de` and `ate` together. */
function periodSearchOf(search: ReportPeriodSearch): ReportPeriodSearch {
  return { mes: search.mes, de: search.de, ate: search.ate };
}

function spreadsheetsOf(hrefOf: (kind: "equipe" | "chamados") => string): DownloadOption[] {
  return [
    {
      kind: "spreadsheet",
      label: "Planilha da equipe",
      description: "Uma linha por pessoa: produção, prazo e notas",
      href: hrefOf("equipe"),
    },
    {
      kind: "spreadsheet",
      label: "Planilha dos chamados",
      description: "Um chamado por linha, sem contato do cliente",
      href: hrefOf("chamados"),
    },
  ];
}

function useReportQuery(search: ReportPeriodSearch): ReportQueryState {
  const query = useQuery(adminReportQueryOptions(periodSearchOf(search)));
  return {
    data: query.data,
    isPending: query.isPending,
    isError: query.isError,
    error: query.error,
    isPlaceholderData: query.isPlaceholderData,
    refetch: query.refetch,
    errorMessage: errorMessage(query.error),
  };
}

/**
 * The month of the support and the team as a team console page: the header with the period,
 * one control row (month, period, "Baixar"), then the shared report body.
 */
function AdminReportPage() {
  const search = Route.useSearch();
  const { session } = Route.useRouteContext();
  const navigate = useNavigate({ from: Route.fullPath });
  const withProfile = useTabProfileLink();
  const query = useReportQuery(search);
  // The clock of the page's first render: "today" for a partial month and the future-month cap.
  const [now] = useState(() => new Date());
  // One switch for the screen and the files: hidden names are "Atendente N" in both.
  const [showNames, setShowNames] = useState(true);
  const period = useMemo(() => resolveReportPeriod(search, now), [search, now]);
  const onPeriodChange = useCallback(
    (next: ReportPeriodSearch) => void navigate({ search: periodSearchOf(next), replace: true }),
    [navigate],
  );
  const periodSearch = reportPeriodSearchOf(period);
  const spreadsheets = spreadsheetsOf((kind) =>
    withProfile(adminExportHref(kind, periodSearch, showNames)),
  );
  const chamadosHref = withProfile(adminExportHref("chamados", periodSearch, showNames));
  const body =
    query.data === undefined ? null : (
      <AdminReportBody
        served={query.data}
        casesHref={chamadosHref}
        names={{ show: showNames, onChange: setShowNames }}
      />
    );
  return (
    <AdminPage
      title="Relatório do suporte"
      description={
        <span className="tabular-nums">
          {reportHeadingLine(period, query.data?.generatedAt ?? null)}
        </span>
      }
    >
      <ReportPrintMark />
      <div className="print:hidden">
        <ListToolbar>
          <MonthlyReportControls
            period={period}
            onPeriodChange={onPeriodChange}
            spreadsheets={spreadsheets}
            teamNames={{ checked: showNames, onChange: setShowNames }}
            showStatus={false}
          />
        </ListToolbar>
      </div>
      <QueueNowStrip />
      <MonthlyReportContent
        period={period}
        showStatus={false}
        query={query}
        body={body}
        generatedBy={session.user.name}
      />
    </AdminPage>
  );
}
