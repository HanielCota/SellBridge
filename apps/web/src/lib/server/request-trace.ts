import { createMiddleware } from "@tanstack/react-start";

/**
 * Gives each request its own trace number: every log entry written while it runs, and the jobs
 * it queues for the worker, carry it (admin "Registros"). The trace module needs Node's async
 * context, so it is loaded here on the server only, never in the page bundle.
 */
export const requestTraceMiddleware = createMiddleware().server(async ({ next }) => {
  const { newTraceId, withTrace } = await import("@sellbridge/shared/log-trace");
  return await withTrace(newTraceId(), async () => next());
});
