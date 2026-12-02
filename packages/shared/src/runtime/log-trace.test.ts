import { afterEach, describe, expect, it, vi } from "vitest";
import {
  currentTraceId,
  isTraceId,
  newTraceId,
  traceIdOfJobData,
  withTrace,
  withTraceIdField,
} from "./log-trace.ts";
import { addStoredLogListener, logger, type StoredLogEntry } from "./logger.ts";

const TRACE = "0123456789abcdef";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("log trace", () => {
  it("stamps every entry written inside the trace, across awaits, and none outside it", async () => {
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stored: StoredLogEntry[] = [];
    const stop = addStoredLogListener((entry) => stored.push(entry));

    await withTrace(TRACE, async () => {
      logger.info("sale.received");
      await new Promise((resolve) => setTimeout(resolve, 1));
      logger.info("sale.saved");
    });
    logger.info("outside");
    stop();

    expect(stored.map((entry) => entry.traceId)).toEqual([TRACE, TRACE, null]);
  });

  it("makes trace numbers of 16 hexadecimal characters, different each time", () => {
    const first = newTraceId();
    const second = newTraceId();

    expect(isTraceId(first)).toBe(true);
    expect(first).not.toBe(second);
  });

  it("adds the running trace number to job data, and leaves the data alone outside a trace", () => {
    const inside = withTrace(TRACE, () => withTraceIdField({ storeId: "store-1" }));
    const outside = withTraceIdField({ storeId: "store-1" });

    expect(inside).toEqual({ storeId: "store-1", traceId: TRACE });
    expect(outside).toEqual({ storeId: "store-1" });
    expect(currentTraceId()).toBeUndefined();
  });

  it("reads the trace number a job carries, and makes a new one for anything else", () => {
    expect(traceIdOfJobData({ traceId: TRACE })).toBe(TRACE);
    expect(isTraceId(traceIdOfJobData({ traceId: "<script>" }))).toBe(true);
    expect(traceIdOfJobData({ traceId: "<script>" })).not.toBe("<script>");
    expect(isTraceId(traceIdOfJobData(null))).toBe(true);
    expect(isTraceId(traceIdOfJobData({}))).toBe(true);
  });
});
