interface JobEvents {
  readonly name: string;
  on(event: "active", listener: (job: TrackedJob) => void): unknown;
  on(event: "completed", listener: (job: TrackedJob) => void): unknown;
  on(event: "failed", listener: (job: TrackedJob | undefined) => void): unknown;
}

interface TrackedJob {
  readonly id?: string | undefined;
  readonly name: string;
}

export interface RunningJob {
  readonly queue: string;
  readonly job: string;
  readonly jobId: string;
  readonly runningMilliseconds: number;
}

function keyOf(queue: string, job: TrackedJob): string {
  return `${queue}:${job.id ?? job.name}`;
}

/**
 * The jobs the workers are running right now, so a forced exit can name the ones it cuts.
 * `now` is injectable for tests.
 */
export function createRunningJobs(now: () => number = Date.now) {
  const running = new Map<
    string,
    Omit<RunningJob, "runningMilliseconds"> & { startedAt: number }
  >();

  function track(worker: JobEvents): void {
    worker.on("active", (job) => {
      running.set(keyOf(worker.name, job), {
        queue: worker.name,
        job: job.name,
        jobId: job.id ?? "",
        startedAt: now(),
      });
    });
    worker.on("completed", (job) => {
      running.delete(keyOf(worker.name, job));
    });
    worker.on("failed", (job) => {
      if (job === undefined) {
        return;
      }
      running.delete(keyOf(worker.name, job));
    });
  }

  function list(): RunningJob[] {
    const at = now();
    return [...running.values()].map(({ startedAt, ...job }) => ({
      ...job,
      runningMilliseconds: at - startedAt,
    }));
  }

  return { track, list };
}
