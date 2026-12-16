import { listServerLogs } from "@sellbridge/database/repositories";
import { database } from "@/lib/server/database";
import {
  decodeServerLogCursor,
  encodeServerLogCursor,
} from "@/features/admin-problems/server-log-cursor";
import { serverLogWindow } from "@/features/admin-problems/server-log-window";
import { type ListLogsInput, presentLogLines } from "./mcp-logs";

/** The "Registros" tab's query, with every line redacted before it leaves. */
export async function listLogsForClaude(input: ListLogsInput, now: Date) {
  const cursor = decodeServerLogCursor(input.cursor);
  const page = await listServerLogs(database, {
    ...(cursor === undefined ? {} : { cursor }),
    ...serverLogWindow(input, now),
    ...(input.level === undefined ? {} : { levels: [input.level] }),
    ...(input.service === undefined ? {} : { service: input.service }),
    ...(input.event === undefined ? {} : { event: input.event }),
    ...(input.trace === undefined ? {} : { traceId: input.trace }),
    limit: input.limit,
  });
  return {
    lines: presentLogLines(page.items, input.text),
    nextCursor: encodeServerLogCursor(page.nextCursor),
  };
}
