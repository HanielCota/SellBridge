import { traceIdOfJob, withTrace } from "@sellbridge/shared/log-trace";
import { type Job, type Processor, Worker, type WorkerOptions } from "bullmq";

/**
 * A BullMQ worker whose jobs each run inside their trace (see `log-trace.ts`): every log entry a
 * job writes carries the trace number of the request that queued it, or the job's own.
 */
export function tracedWorker(name: string, processor: Processor, options: WorkerOptions): Worker {
  return new Worker(
    name,
    async (job: Job, token?: string, signal?: AbortSignal) =>
      withTrace(traceIdOfJob(name, job), async () => processor(job, token, signal)),
    options,
  );
}

/** Runs `report` inside the trace of the job it is about, when there is one. */
export function inJobTrace(queueName: string, job: Job | undefined, report: () => void): void {
  if (job === undefined) {
    report();
    return;
  }
  withTrace(traceIdOfJob(queueName, job), report);
}
