import { listReportGoals } from "@sellbridge/database/repositories";
import { database } from "@/lib/server/database";
import { knownGoals, type ReportGoal } from "./report-goals";

export async function loadReportGoals(tenantId: string): Promise<ReportGoal[]> {
  return knownGoals(await listReportGoals(database, tenantId));
}
