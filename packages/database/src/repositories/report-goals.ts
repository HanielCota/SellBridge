import { eq } from "drizzle-orm";
import type { Database } from "../client.ts";
import { reportGoals } from "../schema/index.ts";

export interface StoredReportGoal {
  metric: string;
  /** In the indicator's unit: cents, orders or basis points. */
  value: number;
}

export async function listReportGoals(
  database: Database,
  tenantId: string,
): Promise<StoredReportGoal[]> {
  return database
    .select({ metric: reportGoals.metric, value: reportGoals.value })
    .from(reportGoals)
    .where(eq(reportGoals.tenantId, tenantId));
}

/** Replaces every goal of the tenant: an indicator left out has no goal anymore. */
export async function replaceReportGoals(
  database: Database,
  tenantId: string,
  goals: readonly StoredReportGoal[],
): Promise<void> {
  await database.transaction(async (transaction) => {
    await transaction.delete(reportGoals).where(eq(reportGoals.tenantId, tenantId));
    if (goals.length === 0) {
      return;
    }
    await transaction
      .insert(reportGoals)
      .values(goals.map((goal) => ({ tenantId, metric: goal.metric, value: goal.value })));
  });
}
