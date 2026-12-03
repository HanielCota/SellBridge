import { reportPeriodSearchSchema } from "@sellbridge/shared/schemas";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { STATEMENT_CURSOR_MAX_LENGTH } from "@/features/supplier-panel/statement/statement-cursor";
import { staffMiddleware } from "@/lib/server/middleware";
import { loadFeeCheckParcels, loadFeeCheckSummary } from "./fee-check.server";

/** SellBridge's own money: admins only, like the fee settings. */
export const getFeeCheckSummaryFn = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("settings.manage")])
  .validator(reportPeriodSearchSchema)
  .handler(async ({ data }) => loadFeeCheckSummary({ search: data, now: new Date() }));

export const listFeeCheckParcelsFn = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("settings.manage")])
  .validator(
    reportPeriodSearchSchema.extend({
      supplierId: z.uuid(),
      onlyProblems: z.boolean(),
      cursor: z.string().max(STATEMENT_CURSOR_MAX_LENGTH).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supplierId, onlyProblems, cursor, ...search } = data;
    return loadFeeCheckParcels({ search, supplierId, onlyProblems, cursor, now: new Date() });
  });
