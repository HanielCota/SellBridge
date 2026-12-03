import { describe, expect, test } from "vitest";
import { scanCodeProblem, scanSummary, withRead, type ScanLogEntry } from "./scan-log";

describe("withRead", () => {
  test("replaces a code read again and counts its reads", () => {
    const first = withRead([], { id: "a", code: "abc123" });

    const again = withRead(first, { id: "b", code: "ABC123" });

    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ id: "b", reads: 2, state: "pending" });
  });

  test("puts a new code on top of the earlier ones", () => {
    const first = withRead([], { id: "a", code: "PEDIDO-1" });

    const next = withRead(first, { id: "b", code: "PEDIDO-2" });

    expect(next.map((entry) => entry.code)).toEqual(["PEDIDO-2", "PEDIDO-1"]);
  });
});

describe("scanCodeProblem", () => {
  test("refuses a code too short to be an order or a tracking code", () => {
    expect(scanCodeProblem("a")).toMatch(/curto demais/);
  });

  test("accepts an order number", () => {
    expect(scanCodeProblem("2000123")).toBeNull();
  });
});

describe("scanSummary", () => {
  test("counts the parcels that went through and the ones with a problem", () => {
    const entries: ScanLogEntry[] = [
      { id: "a", code: "AAAA", reads: 1, state: "done", message: "ok" },
      { id: "b", code: "BBBB", reads: 1, state: "failed", message: "não achou" },
      { id: "c", code: "CCCC", reads: 1, state: "pending" },
    ];

    const summary = scanSummary(entries);

    expect(summary).toEqual({ done: 1, failed: 1 });
  });
});
