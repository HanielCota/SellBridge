import type { Database } from "@sellbridge/database";
import {
  hasServerLogSince,
  pruneServerLogs,
  type ServerLogPruneResult,
  type ServerLogUsage,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import {
  SERVER_LOG_ALERT_SHARE,
  SERVER_LOG_MAXIMUM_BYTES,
  SERVER_LOG_RETENTION_DAYS,
} from "@sellbridge/shared/server-logs";

export const SERVER_LOG_NEAR_CAP_EVENT = "server_logs.near_cap";

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;
const MEGABYTE = 1024 * 1024;

export interface ServerLogRetentionDependencies {
  readonly database: Database;
  readonly now?: () => Date;
  /** The cap; the tests use a small one. */
  readonly maximumBytes?: number;
}

/** Whether the history takes the alert's share of its cap or more. */
export function isNearServerLogCap(usage: ServerLogUsage, maximumBytes: number): boolean {
  return usage.bytes >= maximumBytes * SERVER_LOG_ALERT_SHARE;
}

function megabytes(bytes: number): number {
  return Math.round(bytes / MEGABYTE);
}

/**
 * One error a day at most while the history is near its cap: the error alerts post it to the
 * team's chat. The day's limit is read from the history itself, so a deploy does not reset it.
 */
async function alertWhenNearCap(
  database: Database,
  usage: ServerLogUsage,
  options: { now: Date; maximumBytes: number },
) {
  const { now, maximumBytes } = options;
  if (!isNearServerLogCap(usage, maximumBytes)) {
    return;
  }
  const dayAgo = new Date(now.getTime() - DAY_MILLISECONDS);
  if (await hasServerLogSince(database, SERVER_LOG_NEAR_CAP_EVENT, dayAgo)) {
    return;
  }
  logger.error(SERVER_LOG_NEAR_CAP_EVENT, {
    usedMegabytes: megabytes(usage.bytes),
    capMegabytes: megabytes(maximumBytes),
    rows: usage.rows,
    reason: `O histórico de registros do servidor passou de ${Math.round(SERVER_LOG_ALERT_SHARE * 100)}% do limite de ${megabytes(maximumBytes)} MB: os registros mais antigos são apagados antes dos ${SERVER_LOG_RETENTION_DAYS} dias.`,
  });
}

/**
 * Hourly: deletes the server log entries past their 7 days and, over the 300 MB cap, the
 * oldest ones; then alerts once a day while the history is near the cap.
 */
export function createServerLogRetentionProcessor(dependencies: ServerLogRetentionDependencies) {
  return async function processServerLogRetention(): Promise<ServerLogPruneResult> {
    const now = dependencies.now?.() ?? new Date();
    const maximumBytes = dependencies.maximumBytes ?? SERVER_LOG_MAXIMUM_BYTES;
    const result = await pruneServerLogs(dependencies.database, { now, maximumBytes });
    if (result.expired > 0 || result.overCap > 0) {
      logger.info("server_logs.pruned", {
        expired: result.expired,
        overCap: result.overCap,
        rows: result.usage.rows,
        usedMegabytes: megabytes(result.usage.bytes),
      });
    }
    await alertWhenNearCap(dependencies.database, result.usage, { now, maximumBytes });
    return result;
  };
}
