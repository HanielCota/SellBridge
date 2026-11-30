import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addProblemLogListener, type ProblemLogEntry } from "./logger.ts";
import { FATAL_EXIT_DELAY_IN_MS, installProcessSafetyNet } from "./process-safety-net.ts";

class FakeProcess extends EventEmitter {
  readonly exit = vi.fn<(code: number) => void>();
}

let entries: ProblemLogEntry[] = [];
let stopListening: () => void = () => undefined;

beforeEach(() => {
  entries = [];
  stopListening = addProblemLogListener((entry) => entries.push(entry));
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  vi.useFakeTimers();
});

afterEach(() => {
  stopListening();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("installProcessSafetyNet", () => {
  it("logs an unhandled rejection as an error and keeps the process running", () => {
    const target = new FakeProcess();
    installProcessSafetyNet({ service: "worker", target });

    target.emit("unhandledRejection", new Error("queue lookup failed"));
    vi.advanceTimersByTime(FATAL_EXIT_DELAY_IN_MS * 2);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ level: "error", event: "process.unhandled_rejection" });
    expect(entries[0]?.line).toContain("queue lookup failed");
    expect(entries[0]?.line).toContain('"service":"worker"');
    expect(target.exit).not.toHaveBeenCalled();
  });

  it("logs an uncaught exception and exits with code 1 only after the alert delay", () => {
    const target = new FakeProcess();
    installProcessSafetyNet({ service: "web", target });

    target.emit("uncaughtException", new Error("listener crashed"));

    expect(entries[0]).toMatchObject({ level: "error", event: "process.uncaught_exception" });
    expect(entries[0]?.line).toContain("listener crashed");
    vi.advanceTimersByTime(FATAL_EXIT_DELAY_IN_MS - 1);
    expect(target.exit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(target.exit).toHaveBeenCalledWith(1);
  });

  it("keeps a single pair of listeners when installed twice", () => {
    const target = new FakeProcess();

    installProcessSafetyNet({ service: "web", target });
    installProcessSafetyNet({ service: "web", target });

    expect(target.listenerCount("unhandledRejection")).toBe(1);
    expect(target.listenerCount("uncaughtException")).toBe(1);
  });
});
