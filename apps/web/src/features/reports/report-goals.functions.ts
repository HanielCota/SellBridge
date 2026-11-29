import { replaceReportGoals } from "@sellbridge/database/repositories";
import { createServerFn } from "@tanstack/react-start";
import { database } from "@/lib/server/database";
import { tenantMiddleware } from "@/lib/server/middleware";
import { reportGoalsInputSchema } from "./report-goals";
import { loadReportGoals } from "./report-goals.server";

/** The reseller's goals for the sales report, as the goals dialog fills its fields. */
export const getReportGoals = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .handler(({ context }) => loadReportGoals(context.tenantId));

/** Replaces every goal of the reseller: an indicator sent without a goal loses its old one. */
export const saveReportGoals = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(reportGoalsInputSchema)
  .handler(async ({ context, data }) => {
    await replaceReportGoals(database, context.tenantId, data.goals);
    return { ok: true };
  });
