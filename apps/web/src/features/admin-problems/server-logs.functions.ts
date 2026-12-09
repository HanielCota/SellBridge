import { listServerLogs, serverLogDiskBytes } from "@sellbridge/database/repositories";
import {
  SERVER_LOG_MAXIMUM_BYTES,
  SERVER_LOG_RETENTION_DAYS,
} from "@sellbridge/shared/server-logs";
import { hideAiServiceNames } from "@sellbridge/shared/ai-service-names";
import { serverLogPageRequestSchema } from "@sellbridge/shared/schemas";
import { createServerFn } from "@tanstack/react-start";
import { database } from "@/lib/server/database";
import { staffMiddleware } from "@/lib/server/middleware";
import { decodeServerLogCursor, encodeServerLogCursor } from "./server-log-cursor";
import { serverLogWindow } from "./server-log-window";

const PAGE_SIZE = 50;

/**
 * `/admin/problemas/registros`: the server's log lines can quote what customers typed, so only
 * roles with `audit.view` (admins) read them, checked on every call like the problems.
 */
export const adminListServerLogs = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("audit.view")])
  .validator(serverLogPageRequestSchema)
  .handler(async ({ data }) => {
    const cursor = decodeServerLogCursor(data.cursor);
    const page = await listServerLogs(database, {
      ...(cursor === undefined ? {} : { cursor }),
      ...serverLogWindow(data, new Date()),
      ...(data.level === undefined ? {} : { levels: [data.level] }),
      ...(data.service === undefined ? {} : { service: data.service }),
      ...(data.event === undefined ? {} : { event: data.event }),
      ...(data.text === undefined ? {} : { text: data.text }),
      ...(data.trace === undefined ? {} : { traceId: data.trace }),
      limit: PAGE_SIZE,
    });
    const items = page.items.map((item) => ({
      ...item,
      line: hideAiServiceNames(item.line),
      loggedAt: item.loggedAt.toISOString(),
    }));
    return { items, nextCursor: encodeServerLogCursor(page.nextCursor) };
  });

/** "Ocupando 12 MB de 300 MB": the room on disk against the cap, with how long entries stay. */
export const adminServerLogUsage = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("audit.view")])
  .handler(async () => ({
    diskBytes: await serverLogDiskBytes(database),
    maximumBytes: SERVER_LOG_MAXIMUM_BYTES,
    retentionDays: SERVER_LOG_RETENTION_DAYS,
  }));
