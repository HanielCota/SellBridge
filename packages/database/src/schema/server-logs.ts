import { sql } from "drizzle-orm";
import { bigint, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { problemServiceEnum, storedLogLevelEnum } from "./enums.ts";

/**
 * Every info, warning and error log entry of the web app and the worker, for the admin
 * "Registros" tab: the containers' own logs are lost at each deploy. Kept 7 days within 300 MB
 * (see `server-logs.ts` in the repositories). `line` is the JSON entry as written to stdout,
 * already redacted by the logger.
 */
export const serverLogs = pgTable(
  "server_logs",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    loggedAt: timestamp({ withTimezone: true }).notNull(),
    service: problemServiceEnum().notNull(),
    level: storedLogLevelEnum().notNull(),
    event: text().notNull(),
    /** The request's or job's trace number: entries of one action share it. */
    traceId: text(),
    /** The deploy that wrote the entry (its commit), or "development". */
    version: text().notNull(),
    line: text().notNull(),
  },
  (table) => [
    index("server_logs_logged_at_idx").on(table.loggedAt.desc(), table.id.desc()),
    index("server_logs_trace_idx")
      .on(table.traceId)
      .where(sql`${table.traceId} is not null`),
    index("server_logs_event_idx").on(table.event, table.loggedAt.desc()),
  ],
);
