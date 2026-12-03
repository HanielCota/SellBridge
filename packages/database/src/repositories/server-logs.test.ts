import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { serverLogs } from "../schema/index.ts";
import { createTestDatabase } from "../testing/fixtures.ts";
import {
  hasServerLogSince,
  insertServerLogs,
  listServerLogs,
  measureServerLogs,
  type NewServerLog,
  pruneServerLogs,
  rowsOverCap,
  serverLogDiskBytes,
} from "./server-logs.ts";

/* Only this file writes `server_logs`, and the database package runs its test files one by one. */
const database = createTestDatabase();
const NOW = new Date("2026-12-02T12:00:00Z");
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

afterEach(async () => {
  await database.delete(serverLogs);
});

function entry(overrides: Partial<NewServerLog> = {}): NewServerLog {
  return {
    loggedAt: NOW,
    service: "web",
    level: "info",
    event: "order.saved",
    traceId: null,
    version: "abc123",
    line: '{"level":"info","event":"order.saved"}',
    ...overrides,
  };
}

function minutesAgo(minutes: number): Date {
  return new Date(NOW.getTime() - minutes * MINUTE);
}

describe("listServerLogs", () => {
  it("lists newest first, one page at a time, without repeating an entry", async () => {
    await insertServerLogs(
      database,
      [1, 2, 3].map((minutes) => entry({ loggedAt: minutesAgo(minutes), event: `e${minutes}` })),
    );
    const since = minutesAgo(60);

    const first = await listServerLogs(database, { since, limit: 2 });
    const cursor = first.nextCursor;
    if (cursor === null) {
      throw new Error("expected a second page");
    }
    const second = await listServerLogs(database, { since, limit: 2, cursor });

    expect(first.items.map((item) => item.event)).toEqual(["e1", "e2"]);
    expect(second.items.map((item) => item.event)).toEqual(["e3"]);
    expect(second.nextCursor).toBeNull();
  });

  it("filters by period, level, process, event, text and trace number", async () => {
    const trace = "0123456789abcdef";
    await insertServerLogs(database, [
      entry({ event: "order.saved", line: "pedido 123 salvo", traceId: trace }),
      entry({ event: "order.failed", level: "error", service: "worker", line: "sem estoque" }),
      entry({ event: "listing.published", loggedAt: minutesAgo(120) }),
    ]);
    const since = minutesAgo(60);
    const events = async (search: Partial<Parameters<typeof listServerLogs>[1]>) =>
      (await listServerLogs(database, { since, limit: 10, ...search })).items.map(
        (item) => item.event,
      );

    expect(await events({})).toHaveLength(2);
    expect(await events({ levels: ["error"] })).toEqual(["order.failed"]);
    expect(await events({ service: "worker" })).toEqual(["order.failed"]);
    expect(await events({ event: "ORDER.SAV" })).toEqual(["order.saved"]);
    expect(await events({ text: "estoque" })).toEqual(["order.failed"]);
    expect(await events({ traceId: trace })).toEqual(["order.saved"]);
    expect(await events({ since: minutesAgo(180), until: minutesAgo(90) })).toEqual([
      "listing.published",
    ]);
  });

  it("reads % and _ in the searched text as plain characters", async () => {
    await insertServerLogs(database, [
      entry({ event: "a", line: "desconto de 50% aplicado" }),
      entry({ event: "b", line: "desconto de 50 reais" }),
    ]);

    const page = await listServerLogs(database, { since: minutesAgo(60), limit: 10, text: "50%" });

    expect(page.items.map((item) => item.event)).toEqual(["a"]);
  });
});

describe("pruneServerLogs", () => {
  it("deletes the entries older than the retention period", async () => {
    await insertServerLogs(database, [
      entry({ event: "old", loggedAt: new Date(NOW.getTime() - 8 * DAY) }),
      entry({ event: "recent", loggedAt: new Date(NOW.getTime() - 6 * DAY) }),
    ]);

    const result = await pruneServerLogs(database, { now: NOW });

    expect(result.expired).toBe(1);
    const left = await database.select({ event: serverLogs.event }).from(serverLogs);
    expect(left.map((row) => row.event)).toEqual(["recent"]);
  });

  it("deletes the oldest entries first when the history is over its cap", async () => {
    await insertServerLogs(
      database,
      Array.from({ length: 10 }, (_, index) =>
        entry({ event: `e${index}`, loggedAt: minutesAgo(10 - index), line: "x".repeat(750) }),
      ),
    );
    const tenRows = (await measureServerLogs(database)).bytes;

    const result = await pruneServerLogs(database, { now: NOW, maximumBytes: tenRows / 2 });

    expect(result.overCap).toBeGreaterThanOrEqual(5);
    expect(result.usage.bytes).toBeLessThanOrEqual(tenRows / 2);
    const left = await database.select({ event: serverLogs.event }).from(serverLogs);
    expect(left.map((row) => row.event)).toContain("e9");
    expect(left.map((row) => row.event)).not.toContain("e0");
  });

  it("deletes nothing while the history is under its cap", async () => {
    await insertServerLogs(database, [entry()]);

    const result = await pruneServerLogs(database, { now: NOW });

    expect(result).toMatchObject({ expired: 0, overCap: 0, usage: { rows: 1 } });
  });
});

describe("rowsOverCap", () => {
  it("brings the history back to 90% of the cap", () => {
    expect(rowsOverCap({ rows: 100, bytes: 1000 }, 1000)).toBe(0);
    expect(rowsOverCap({ rows: 100, bytes: 1200 }, 1000)).toBe(25);
    expect(rowsOverCap({ rows: 0, bytes: 0 }, 1000)).toBe(0);
    expect(rowsOverCap({ rows: 10, bytes: 100_000 }, 10)).toBe(10);
  });
});

describe("hasServerLogSince", () => {
  it("finds an entry of the event kept since the given time only", async () => {
    const event = `server_logs.near_cap_${randomUUID()}`;
    await insertServerLogs(database, [entry({ event, loggedAt: minutesAgo(30) })]);

    expect(await hasServerLogSince(database, event, minutesAgo(60))).toBe(true);
    expect(await hasServerLogSince(database, event, minutesAgo(10))).toBe(false);
  });
});

describe("serverLogDiskBytes", () => {
  it("reads the room the history takes on disk", async () => {
    await insertServerLogs(database, [entry()]);

    expect(await serverLogDiskBytes(database)).toBeGreaterThan(0);
  });
});
