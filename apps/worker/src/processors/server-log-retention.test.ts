import { schema } from "@sellbridge/database";
import { insertServerLogs, type NewServerLog } from "@sellbridge/database/repositories";
import { addStoredLogListener, type StoredLogEntry } from "@sellbridge/shared/logger";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkerTestEnvironment } from "../testing/fixtures.ts";
import {
  createServerLogRetentionProcessor,
  isNearServerLogCap,
  SERVER_LOG_NEAR_CAP_EVENT,
} from "./server-log-retention.ts";

const { database } = createWorkerTestEnvironment();
const NOW = new Date("2026-12-02T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const ONE_GIGABYTE = 1024 * 1024 * 1024;
let heard: StoredLogEntry[] = [];
let stopListening: () => void = () => undefined;

function entry(overrides: Partial<NewServerLog> = {}): NewServerLog {
  return {
    loggedAt: new Date(NOW.getTime() - HOUR),
    service: "worker",
    level: "info",
    event: "test.server_log_retention",
    traceId: null,
    version: "abc123",
    line: "x".repeat(1000),
    ...overrides,
  };
}

beforeEach(() => {
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  heard = [];
  stopListening = addStoredLogListener((logged) => heard.push(logged));
});

afterEach(async () => {
  stopListening();
  vi.restoreAllMocks();
  await database
    .delete(schema.serverLogs)
    .where(eq(schema.serverLogs.event, "test.server_log_retention"));
  await database
    .delete(schema.serverLogs)
    .where(eq(schema.serverLogs.event, SERVER_LOG_NEAR_CAP_EVENT));
});

afterAll(async () => {
  await database.$client.end();
});

function nearCapAlerts(): StoredLogEntry[] {
  return heard.filter((logged) => logged.event === SERVER_LOG_NEAR_CAP_EVENT);
}

describe("server log retention", () => {
  it("alerts the team when the history passes 80% of its cap", async () => {
    await insertServerLogs(database, [entry(), entry()]);
    const retain = createServerLogRetentionProcessor({
      database,
      now: () => NOW,
      maximumBytes: 3000,
    });

    await retain();

    expect(nearCapAlerts()).toHaveLength(1);
    expect(nearCapAlerts()[0]?.level).toBe("error");
  });

  it("alerts at most once a day", async () => {
    await insertServerLogs(database, [
      entry(),
      entry({
        event: SERVER_LOG_NEAR_CAP_EVENT,
        level: "error",
        loggedAt: new Date(NOW.getTime() - 2 * HOUR),
      }),
    ]);
    const retain = createServerLogRetentionProcessor({
      database,
      now: () => NOW,
      maximumBytes: 3000,
    });

    await retain();

    expect(nearCapAlerts()).toHaveLength(0);
  });

  it("stays quiet while the history is well under its cap", async () => {
    await insertServerLogs(database, [entry()]);
    const retain = createServerLogRetentionProcessor({
      database,
      now: () => NOW,
      maximumBytes: ONE_GIGABYTE,
    });

    await retain();

    expect(nearCapAlerts()).toHaveLength(0);
  });
});

describe("isNearServerLogCap", () => {
  it("is near from 80% of the cap", () => {
    expect(isNearServerLogCap({ rows: 1, bytes: 799 }, 1000)).toBe(false);
    expect(isNearServerLogCap({ rows: 1, bytes: 800 }, 1000)).toBe(true);
  });
});
