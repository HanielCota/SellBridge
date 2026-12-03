import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema/index.ts";

export type Database = ReturnType<typeof createDatabase>;

/**
 * Longest a single statement may run before the database cancels it. A statement stuck on a
 * lock or a runaway query would otherwise hold one of the pool's few connections for good.
 */
const DEFAULT_STATEMENT_TIMEOUT_IN_MS = 60_000;

interface DatabaseOptions {
  maxConnections?: number;
  /** Names the connections in `pg_stat_activity`, so a caller's share of the pool shows there. */
  applicationName?: string;
  /** Per statement, in milliseconds; 0 turns the limit off (migrations). Defaults to 60 s. */
  statementTimeoutInMs?: number;
}

export function createDatabase(databaseUrl: string, options: DatabaseOptions = {}) {
  const statementTimeoutInMs = options.statementTimeoutInMs ?? DEFAULT_STATEMENT_TIMEOUT_IN_MS;
  if (!Number.isInteger(statementTimeoutInMs) || statementTimeoutInMs < 0) {
    throw new Error(`Invalid statement timeout: ${statementTimeoutInMs} ms`);
  }
  const connection = {
    statement_timeout: statementTimeoutInMs,
    ...(options.applicationName === undefined ? {} : { application_name: options.applicationName }),
  };
  const client = postgres(databaseUrl, { max: options.maxConnections ?? 10, connection });
  return drizzle({ client, schema, casing: "snake_case" });
}

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The database or an open transaction: for writes that must join the caller's transaction. */
export type DatabaseExecutor = Database | Transaction;
