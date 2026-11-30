import type { AdminReportRows } from "@sellbridge/database/repositories";
import type { ReportPeriod } from "@sellbridge/shared/report-period";
import { STAFF_ROLE_LABELS } from "@sellbridge/shared/staff-access";
import {
  MONTHLY_REPORT_VERSION,
  type MonthlyReport,
  type ReportTeamRow,
} from "@/features/report-kit/report-model";
import { standingCopy, tenureText } from "@/features/support/performance-format";
import { personFacts, personReason } from "@/features/support/performance-team";
import { adminCases } from "./admin-report-cases";
import { adminCharts } from "./admin-report-charts";
import { adminHeadlines } from "./admin-report-headlines";
import { adminIndicators } from "./admin-report-indicators";
import { adminTeamOf, periodRowsOf, type AdminTeamMember } from "./admin-report-rows";
import { adminReportRules } from "./admin-report-rules";

/**
 * A person in the team tab's words: role and tenure, their word with the reason, and five facts.
 * Names are kept in the report (and its snapshot); the page hides them on request.
 */
export function teamRowOf(member: AdminTeamMember): ReportTeamRow {
  const { performance } = member;
  const role = `${STAFF_ROLE_LABELS[performance.role]} · ${tenureText(performance)}`;
  return {
    id: performance.id,
    name: performance.name,
    role: member.former ? `${role} · saiu da equipe` : role,
    standing: standingCopy(performance),
    reason: personReason(performance),
    facts: personFacts(performance),
  };
}

/** The admin's monthly report of the support and the team, from the rows of the database. */
export function buildAdminReport(input: {
  rows: AdminReportRows;
  period: ReportPeriod;
  now: Date;
}): MonthlyReport {
  const { rows, period, now } = input;
  const periodRows = periodRowsOf(rows.performance, period);
  const { current } = periodRows;
  const empty =
    current.opened.length === 0 && current.resolutions.length === 0 && current.ratings.length === 0;
  const indicators = adminIndicators({ rows, period: periodRows, from: period.from, now });
  return {
    version: MONTHLY_REPORT_VERSION,
    title: "Relatório do suporte e da equipe",
    itemNoun: "chamado",
    empty,
    headlines: adminHeadlines(indicators),
    indicators,
    charts: adminCharts({ rows: rows.performance, period: periodRows, reportPeriod: period, now }),
    attention: null,
    cases: adminCases(periodRows, now),
    team: adminTeamOf(rows, periodRows, now).map(teamRowOf),
    rules: adminReportRules(period),
  };
}
