import { addStoredLogListener, type StoredLogEntry } from "@sellbridge/shared/logger";
import type { ProblemService } from "@sellbridge/shared/problem-areas";
import { SERVER_LOG_MAXIMUM_LINE_LENGTH } from "@sellbridge/shared/server-logs";
import type { Database } from "./client.ts";
import { insertServerLogs, type NewServerLog } from "./repositories/server-logs.ts";

export interface LogStoreOptions {
  service: ProblemService;
  /** The deploy writing the entries (its commit), or "development". */
  version: string;
  flushIntervalMilliseconds?: number;
  /** Entries kept between two writes; beyond it they are counted as dropped. */
  maximumBuffer?: number;
  now?: () => Date;
  /** Where the store reports its own failures; never the logger, which would feed it back. */
  reportFailure?: (line: string) => void;
}

export interface LogStore {
  /** Writes what is buffered now (tests, shutdown). Never throws. */
  flush: () => Promise<void>;
  /** Stops listening and the timer; what is still buffered is dropped. */
  stop: () => void;
}

const DEFAULT_FLUSH_INTERVAL_MILLISECONDS = 2000;
/** A burst beyond this between two writes (a loop gone wrong) is counted, not kept. */
const DEFAULT_MAXIMUM_BUFFER = 5000;
/** One failure line per minute at most: a database outage must not flood stderr. */
const FAILURE_REPORT_INTERVAL_MILLISECONDS = 60 * 1000;
const MAXIMUM_VERSION_LENGTH = 100;

function writeToStderr(line: string): void {
  process.stderr.write(`${line}\n`);
}

/** A cut line is no longer JSON; the screen shows it as text. */
function boundedLine(line: string): string {
  if (line.length <= SERVER_LOG_MAXIMUM_LINE_LENGTH) {
    return line;
  }
  return `${line.slice(0, SERVER_LOG_MAXIMUM_LINE_LENGTH - 1)}…`;
}

/** Turns a logged entry into the row to keep; a time the logger wrote is always valid ISO. */
export function serverLogOf(
  entry: StoredLogEntry,
  service: ProblemService,
  version: string,
): NewServerLog {
  return {
    loggedAt: new Date(entry.time),
    service,
    level: entry.level,
    event: entry.event,
    traceId: entry.traceId,
    version: version.slice(0, MAXIMUM_VERSION_LENGTH),
    line: boundedLine(entry.line),
  };
}

class LogBuffer {
  #pending: NewServerLog[] = [];
  readonly #maximum: number;
  #dropped = 0;

  constructor(maximum: number) {
    this.#maximum = maximum;
  }

  add(entry: NewServerLog): void {
    if (this.#pending.length >= this.#maximum) {
      this.#dropped += 1;
      return;
    }
    this.#pending.push(entry);
  }

  /** Empties the buffer, returning what it held and how many entries did not fit. */
  take(): { entries: NewServerLog[]; dropped: number } {
    const taken = { entries: this.#pending, dropped: this.#dropped };
    this.#pending = [];
    this.#dropped = 0;
    return taken;
  }
}

/** Why a write failed, without the message: a failed query's message carries its values. */
function failureKind(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    return String(error.code);
  }
  return error instanceof Error ? error.name : "unknown";
}

/** Writes the buffer to the database; one write at a time, never throwing. */
class LogWriter {
  readonly #database: Database;
  readonly #buffer: LogBuffer;
  readonly #now: () => Date;
  readonly #reportFailure: (line: string) => void;
  readonly #service: ProblemService;
  #lastFailureReportAt = Number.NEGATIVE_INFINITY;
  #writing: Promise<void> | null = null;

  constructor(database: Database, buffer: LogBuffer, options: LogStoreOptions) {
    this.#database = database;
    this.#buffer = buffer;
    this.#now = options.now ?? (() => new Date());
    this.#reportFailure = options.reportFailure ?? writeToStderr;
    this.#service = options.service;
  }

  get busy(): boolean {
    return this.#writing !== null;
  }

  async flush(): Promise<void> {
    if (this.#writing !== null) {
      await this.#writing;
    }
    this.#writing = this.#write();
    try {
      await this.#writing;
    } finally {
      this.#writing = null;
    }
  }

  async #write(): Promise<void> {
    const { entries, dropped } = this.#buffer.take();
    if (dropped > 0) {
      this.#report("server_logs.dropped", { dropped });
    }
    try {
      await insertServerLogs(this.#database, entries);
    } catch (error) {
      this.#report("server_logs.write_failed", {
        reason: failureKind(error),
        lost: entries.length,
      });
    }
  }

  #report(event: string, fields: Record<string, unknown>): void {
    const current = this.#now().getTime();
    if (current - this.#lastFailureReportAt < FAILURE_REPORT_INTERVAL_MILLISECONDS) {
      return;
    }
    this.#lastFailureReportAt = current;
    const line = { level: "warn", event, service: this.#service, ...fields };
    this.#reportFailure(JSON.stringify(line));
  }
}

/**
 * Starts keeping every info, warning and error log entry in `server_logs` (admin "Registros").
 * Logging stays synchronous and cheap: entries are buffered and a timer writes them in batches.
 * A failed write is reported at most once a minute on stderr and its entries are dropped:
 * keeping the history never breaks or slows the request or job that logged.
 */
export function installLogStore(database: Database, options: LogStoreOptions): LogStore {
  const buffer = new LogBuffer(options.maximumBuffer ?? DEFAULT_MAXIMUM_BUFFER);
  const writer = new LogWriter(database, buffer, options);
  const stopListening = addStoredLogListener((entry) => {
    buffer.add(serverLogOf(entry, options.service, options.version));
  });
  const timer = setInterval(() => {
    if (!writer.busy) {
      void writer.flush();
    }
  }, options.flushIntervalMilliseconds ?? DEFAULT_FLUSH_INTERVAL_MILLISECONDS);
  timer.unref();

  return {
    flush: async () => writer.flush(),
    stop: () => {
      stopListening();
      clearInterval(timer);
    },
  };
}
