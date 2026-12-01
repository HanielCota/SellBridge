import { getSupportQueueRows } from "@sellbridge/database/repositories";
import { resolveReportPeriod } from "@sellbridge/shared/report-period";
import { reportPeriodSearchSchema } from "@sellbridge/shared/schemas";
import { createServerFn } from "@tanstack/react-start";
import { serveMonthlyReport } from "@/features/report-kit/report-snapshot.server";
import { staffMiddleware } from "@/lib/server/middleware";
import { database } from "@/lib/server/database";
import { queueNowOf } from "./admin-report-heading";
import { computeAdminReport } from "./admin-report.server";

/** The platform's support report: one per month for the whole team, kept once the month closes. */
export const getAdminMonthlyReport = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("support.metrics")])
  .validator(reportPeriodSearchSchema)
  .handler(async ({ data }) => {
    const now = new Date();
    const period = resolveReportPeriod(data, now);
    return serveMonthlyReport({
      scope: "admin",
      ownerId: "platform",
      period,
      now,
      compute: () => computeAdminReport(period, now),
    });
  });

/** The support queue right now, for the strip above the month: never kept with a snapshot. */
export const getAdminQueueNow = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("support.metrics")])
  .handler(async () => queueNowOf(await getSupportQueueRows(database, new Date())));
