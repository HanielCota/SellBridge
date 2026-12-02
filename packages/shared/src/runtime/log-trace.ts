import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import { setLogTraceReader } from "./logger.ts";

/**
 * Trace numbers: every log entry written while one request (web) or one job (worker) runs carries
 * the same `traceId`, so the admin "Registros" tab shows an action from start to end. A job the
 * web queues carries the request's number in its data, so the worker's entries join it.
 * Pages never load this module (it needs Node).
 */
const traceStorage = new AsyncLocalStorage<string>();

const TRACE_ID_BYTES = 8;
const TRACE_ID_PATTERN = /^[0-9a-f]{16}$/;

/** Makes the logger stamp each entry with the running trace number (web and worker, at start). */
export function installLogTraceStamping(): void {
  setLogTraceReader(() => traceStorage.getStore());
}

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

/** The part of a queued job its trace number comes from. */
export interface TracedJob {
  readonly data: unknown;
  readonly id?: string | undefined;
  readonly timestamp: number;
}

function carriedTraceId(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null || !("traceId" in data)) {
    return undefined;
  }
  return isTraceId(data.traceId) ? data.traceId : undefined;
}

/**
 * The trace number of a job: the one the request that queued it put in its data, or else one
 * derived from the queue, the job id and when it was queued, so every attempt of the job and
 * the report of its failure share it.
 */
export function traceIdOfJob(queueName: string, job: TracedJob): string {
  const carried = carriedTraceId(job.data);
  if (carried !== undefined) {
    return carried;
  }
  return createHash("sha256")
    .update(`${queueName}:${job.id ?? ""}:${job.timestamp}`)
    .digest("hex")
    .slice(0, TRACE_ID_BYTES * 2);
}
