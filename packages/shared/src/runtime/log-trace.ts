import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { setLogTraceReader } from "./logger.ts";

/**
 * Trace numbers: every log entry written while one request (web) or one job (worker) runs carries
 * the same `traceId`, so the admin "Registros" tab shows an action from start to end. A job the
 * web queues carries the request's number in its data, so the worker's entries join it.
 * Importing this module turns the stamping on; pages never load it (it needs Node).
 */
const traceStorage = new AsyncLocalStorage<string>();

const TRACE_ID_BYTES = 8;
const TRACE_ID_PATTERN = /^[0-9a-f]{16}$/;

setLogTraceReader(() => traceStorage.getStore());

/** A new trace number: 16 hexadecimal characters, short enough to read and to search. */
export function newTraceId(): string {
  return randomBytes(TRACE_ID_BYTES).toString("hex");
}

/** Whether a value read from outside (job data, a URL) is a trace number. */
export function isTraceId(value: unknown): value is string {
  return typeof value === "string" && TRACE_ID_PATTERN.test(value);
}

/** Runs `work` with every log entry it writes, awaited or not, stamped with `traceId`. */
export function withTrace<Result>(traceId: string, work: () => Result): Result {
  return traceStorage.run(traceId, work);
}

/** The trace number of the request or job running now, if any. */
export function currentTraceId(): string | undefined {
  return traceStorage.getStore();
}

/**
 * The job data with the running request's trace number added (`traceId`), so the worker's
 * entries for that job join the request's. Outside a trace the data goes unchanged.
 */
export function withTraceIdField<Data extends object>(data: Data): Data {
  const traceId = currentTraceId();
  if (traceId === undefined) {
    return data;
  }
  return { ...data, traceId };
}

/** The trace number a job carries in its data, or a new one when it carries none. */
export function traceIdOfJobData(data: unknown): string {
  if (typeof data !== "object" || data === null || !("traceId" in data)) {
    return newTraceId();
  }
  return isTraceId(data.traceId) ? data.traceId : newTraceId();
}
