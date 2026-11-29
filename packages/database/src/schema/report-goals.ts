import { sql } from "drizzle-orm";
import { bigint, check, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";

/**
 * The monthly goals a reseller sets for the sales report, one row per indicator. `value` is an
 * integer in the indicator's unit: cents for money, orders for counts, basis points (1/100 of a
 * percent) for rates. Whether a goal is a floor or a ceiling comes from the indicator, not the row.
 */
export const reportGoals = pgTable(
  "report_goals",
  {
    tenantId: text("tenant_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    metric: text("metric").notNull(),
    value: bigint("value", { mode: "number" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.metric] }),
    check("report_goals_value_non_negative", sql`${table.value} >= 0`),
  ],
);
