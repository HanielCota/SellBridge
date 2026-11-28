import { reportPeriodSearchOf, resolveReportPeriod } from "@sellbridge/shared/report-period";
import { reportPeriodSearchSchema, type ReportPeriodSearch } from "@sellbridge/shared/schemas";
import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo, useState } from "react";
import type { DownloadOption } from "@/components/report-kit/download-menu";
import { AdminPage, AdminStatus } from "@/components/admin-console";
import { ListToolbar } from "@/components/data/list-toolbar";
import {
  MonthlyReportContent,
  MonthlyReportControls,
  ReportPrintMark,
  reportRangeLine,
  reportStatusLabel,
  type ReportQueryState,
} from "@/components/report-kit/monthly-report-page";
import { ReportTeam } from "@/components/report-kit/report-team";
import { adminExportHref } from "@/features/admin-report/admin-download-links";
import { CREDIT_RULE } from "@/features/admin-report/admin-report-rules";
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
  head: () => ({ meta: [{ title: "Relatório do suporte e da equipe | SellBridge" }] }),
  component: AdminReportPage,
});

/** Only the report's own params: another month replaces `mes`, `de` and `ate` together. */
function periodSearchOf(search: ReportPeriodSearch): ReportPeriodSearch {
  return { mes: search.mes, de: search.de, ate: search.ate };
}

/** The page's period at a glance: its status pill and the exact dates it covers. */
function PeriodLine({ period }: { period: ReturnType<typeof resolveReportPeriod> }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
      <AdminStatus
        tone={period.status === "closed" ? "success" : "neutral"}
        label={reportStatusLabel(period)}
      />
      {reportRangeLine(period)}
    </span>
  );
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

type ReportTeamRows = NonNullable<ReportQueryState["data"]>["report"]["team"];

function useReportQuery(search: ReportPeriodSearch): ReportQueryState & {
  team: ReportTeamRows | undefined;
} {
  const query = useQuery(adminReportQueryOptions(periodSearchOf(search)));
  return {
    data: query.data,
    isPending: query.isPending,
    isError: query.isError,
    error: query.error,
    isPlaceholderData: query.isPlaceholderData,
    refetch: query.refetch,
    errorMessage: errorMessage(query.error),
    team: query.data?.report.team,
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
  const team =
    query.team === undefined || query.team === null ? null : (
      <ReportTeam
        rows={query.team}
        showNames={showNames}
        onShowNamesChange={setShowNames}
        creditRule={CREDIT_RULE}
      />
    );
  return (
    <AdminPage
      back={{ to: "/admin/chamados/metricas", label: "Desempenho do suporte" }}
      title="Relatório do suporte e da equipe"
      description={<PeriodLine period={period} />}
    >
      <ReportPrintMark />
      <div className="print:hidden">
        <ListToolbar>
          <MonthlyReportControls
            period={period}
            onPeriodChange={onPeriodChange}
            spreadsheets={spreadsheets}
            teamNames={{ checked: showNames, onChange: setShowNames }}
          />
        </ListToolbar>
      </div>
      <MonthlyReportContent
        period={period}
        query={query}
        team={team}
        generatedBy={session.user.name}
      />
    </AdminPage>
  );
}
