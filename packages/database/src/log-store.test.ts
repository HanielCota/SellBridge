import { randomUUID } from "node:crypto";
import { logger } from "@sellbridge/shared/logger";
import { SERVER_LOG_MAXIMUM_LINE_LENGTH } from "@sellbridge/shared/server-logs";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabase } from "./client.ts";
import { installLogStore, type LogStore, serverLogOf } from "./log-store.ts";
import { serverLogs } from "./schema/index.ts";
import { createTestDatabase } from "./testing/fixtures.ts";

const database = createTestDatabase();
let store: LogStore | null = null;
let stdoutWrites: string[] = [];

beforeEach(() => {
  stdoutWrites = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdoutWrites.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});

afterEach(async () => {
  store?.stop();
  store = null;
  vi.restoreAllMocks();
});

async function rowsOfEvent(event: string) {
  return database.select().from(serverLogs).where(eq(serverLogs.event, event));
}

describe("installLogStore", () => {
  it("keeps info, warning and error entries in one write, but never debug", async () => {
    const event = `test.log_store_${randomUUID()}`;
    store = installLogStore(database, { service: "worker", version: "abc123" });

    logger.debug(event);
    logger.info(event, { step: 1 });
    logger.warn(event, { step: 2 });
    logger.error(event, { step: 3 });
    await store.flush();

    const rows = await rowsOfEvent(event);
    expect(rows.map((row) => row.level).toSorted()).toEqual(["error", "info", "warn"]);
    expect(rows[0]).toMatchObject({ service: "worker", version: "abc123" });
    await database.delete(serverLogs).where(eq(serverLogs.event, event));
  });

  it("keeps the line redacted exactly as the logger wrote it", async () => {
    const event = `test.log_store_${randomUUID()}`;
    store = installLogStore(database, { service: "web", version: "abc123" });

    logger.info(event, { customerEmail: "ana@example.com", accessToken: "secret-value" });
    const written = (stdoutWrites.at(-1) ?? "").trimEnd();
    await store.flush();

    const [row] = await rowsOfEvent(event);
    expect(row?.line).toBe(written);
    expect(row?.line).not.toContain("ana@example.com");
    expect(row?.line).not.toContain("secret-value");
    await database.delete(serverLogs).where(eq(serverLogs.event, event));
  });

  it("reports a failed write on stderr only, without throwing or logging it back", async () => {
    const event = `test.log_store_${randomUUID()}`;
    const broken = createDatabase("postgres://nobody:wrong@127.0.0.1:1/none", {
      maxConnections: 1,
    });
    const reports: string[] = [];
    store = installLogStore(broken, {
      service: "web",
      version: "abc123",
      reportFailure: (line) => reports.push(line),
    });

    logger.info(event);
    await store.flush();
    logger.info(event);
    await store.flush();

    expect(reports).toHaveLength(1);
    expect(JSON.parse(reports[0] ?? "{}")).toMatchObject({
      event: "server_logs.write_failed",
      lost: 1,
    });
    expect(await rowsOfEvent(event)).toHaveLength(0);
  });

  it("counts the entries beyond the buffer instead of keeping them", async () => {
    const event = `test.log_store_${randomUUID()}`;
    const reports: string[] = [];
    store = installLogStore(database, {
      service: "web",
      version: "abc123",
      maximumBuffer: 2,
      reportFailure: (line) => reports.push(line),
    });

    logger.info(event);
    logger.info(event);
    logger.info(event);
    await store.flush();

    expect(await rowsOfEvent(event)).toHaveLength(2);
    expect(JSON.parse(reports[0] ?? "{}")).toMatchObject({
      event: "server_logs.dropped",
      dropped: 1,
    });
    await database.delete(serverLogs).where(eq(serverLogs.event, event));
  });
});

describe("serverLogOf", () => {
  it("cuts a line longer than the limit", () => {
    const line = "x".repeat(SERVER_LOG_MAXIMUM_LINE_LENGTH + 50);

    const row = serverLogOf(
      { level: "info", event: "e", time: "2026-12-02T10:00:00.000Z", traceId: null, line },
      "web",
      "abc123",
    );

    expect(row.line).toHaveLength(SERVER_LOG_MAXIMUM_LINE_LENGTH);
    expect(row.line.endsWith("…")).toBe(true);
    expect(row.loggedAt.toISOString()).toBe("2026-12-02T10:00:00.000Z");
  });
});
