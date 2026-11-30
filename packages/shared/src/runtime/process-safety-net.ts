import { logger } from "./logger.ts";

/** Alert delivery gives up after 3 s, so the process waits a little longer before it exits. */
export const FATAL_EXIT_DELAY_IN_MS = 3500;

const INSTALLED_MARK = Symbol.for("sellbridge.process-safety-net");

/** The part of `process` the safety net uses; tests pass an EventEmitter instead. */
export interface SafetyNetProcess {
  on(event: "unhandledRejection", listener: (reason: unknown) => void): unknown;
  on(event: "uncaughtException", listener: (error: Error) => void): unknown;
  exit(code: number): unknown;
}

/**
 * Logs (and so alerts and records in Problemas) any error nothing else caught, instead of the
 * process dying with a bare stack on stderr. A promise rejected without a handler leaves the
 * process usable, so it keeps running. An uncaught exception leaves it in an unknown state, as
 * the Node.js docs warn, so it exits with code 1 after the alert had time to go out and the
 * container restarts it clean. Installing twice (a dev reload) keeps a single pair of listeners.
 */
export function installProcessSafetyNet(options: {
  service: string;
  target?: SafetyNetProcess;
}): void {
  const target: SafetyNetProcess = options.target ?? process;
  if (Reflect.get(target, INSTALLED_MARK) === true) {
    return;
  }
  Reflect.set(target, INSTALLED_MARK, true);
  const { service } = options;

  target.on("unhandledRejection", (reason) => {
    logger.error("process.unhandled_rejection", { service, error: reason });
  });

  target.on("uncaughtException", (error) => {
    logger.error("process.uncaught_exception", {
      service,
      error,
      exitInMs: FATAL_EXIT_DELAY_IN_MS,
    });
    setTimeout(() => target.exit(1), FATAL_EXIT_DELAY_IN_MS);
  });
}
