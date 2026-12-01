import {
  countAuditBySource,
  listAuditActors,
  listAuditEntries,
} from "@sellbridge/database/repositories";
import { auditSearchSchema } from "@sellbridge/shared/schemas";
import { createServerFn } from "@tanstack/react-start";
import { database } from "@/lib/server/database";
import { staffMiddleware } from "@/lib/server/middleware";
import { auditPeriodStart } from "./audit-timeline";

/**
 * `/admin/auditoria`: only roles with `audit.view` (admins) read the platform's trail. Returns
 * the page, the count of each area tab and the people for the "Pessoa da equipe" filter.
 */
export const adminListAudit = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("audit.view")])
  .validator(auditSearchSchema)
  .handler(async ({ data }) => {
    const filters = {
      actorId: data.actor,
      query: data.query,
      from: auditPeriodStart(data.period, new Date()),
    };
    const [page, counts, actors] = await Promise.all([
      listAuditEntries(database, {
        ...filters,
        source: data.source,
        page: data.page,
        pageSize: data.pageSize,
      }),
      countAuditBySource(database, filters),
      listAuditActors(database),
    ]);
    return { ...page, counts, actors };
  });
