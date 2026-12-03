import type { JobSchedulerTemplateOptions } from "bullmq";

/**
 * Each recurring run is a sweep the next run repeats anyway, so trying it again is safe. A database,
 * Redis or provider blip then ends as a warning on the first attempt instead of a final failure
 * that alerts the team and lands on the Problemas page.
 */
const RECURRING_JOB_ATTEMPTS = 3;

/** First retry after 5 s, then 10 s: short enough to finish before a slow sweep's next run. */
const RECURRING_RETRY_DELAY_IN_MILLISECONDS = 5000;

/** The job every recurring scheduler adds on each run. */
export function recurringJobTemplate(id: string): {
  name: string;
  data: Record<string, never>;
  opts: JobSchedulerTemplateOptions;
} {
  return {
    name: id,
    data: {},
    opts: {
      attempts: RECURRING_JOB_ATTEMPTS,
      backoff: { type: "exponential", delay: RECURRING_RETRY_DELAY_IN_MILLISECONDS },
      removeOnComplete: 10,
      removeOnFail: 50,
    },
  };
}
