import { LOG_LEVELS, logLevelEnvironmentSchema } from "./environment.ts";
import { withFallback } from "../schemas/fallback.ts";

type LogLevel = (typeof LOG_LEVELS)[number];

type LogFields = Readonly<Record<string, unknown>>;

const LEVEL_PRIORITY: Readonly<Record<LogLevel, number>> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/**
 * Keys whose values never reach the logs, matched case-insensitively anywhere in the key. The card
 * names keep a payment card typed on SellBridge's form out of the logs (PCI DSS 3.3 and 3.4).
 */
const SENSITIVE_KEY_PATTERN =
  /token|secret|password|authorization|cookie|email|cpf|cnpj|phone|address|verifier|^card$|creditcard|cardnumber|ccv|cvv|securitycode/i;
const REDACTED = "[redacted]";
const MASKED_CARD_NUMBER = "[card number]";
/** 13 to 19 digits, as a card number is printed: together or in groups split by a space or dash. */
const CARD_NUMBER_CANDIDATE = /\b\d(?:[ -]?\d){12,18}\b/g;

/** Whether a field's value never reaches the logs because of its name ("accessToken", "email"). */
export function isSensitiveLogKey(key: string): boolean {
  return key !== "" && SENSITIVE_KEY_PATTERN.test(key);
}

/** The Luhn check every card number passes, so other long numbers (order ids) stay readable. */
function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    const digit = Number(digits.charAt(digits.length - 1 - index));
    const doubled = index % 2 === 1 ? digit * 2 : digit;
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return sum % 10 === 0;
}

/** Masks card numbers wherever a text carries one: an error that echoed a request, a note. */
function maskCardNumbers(text: string): string {
  return text.replaceAll(CARD_NUMBER_CANDIDATE, (candidate) =>
    passesLuhn(candidate.replaceAll(/\D/g, "")) ? MASKED_CARD_NUMBER : candidate,
  );
}

const logLevelSchema = withFallback(logLevelEnvironmentSchema, "info");

function minimumLevel(): LogLevel {
  return logLevelSchema.parse(process.env.LOG_LEVEL);
}

function serializeValue(key: string, value: unknown): unknown {
  if (isSensitiveLogKey(key)) {
    return REDACTED;
  }
  if (value instanceof Error) {
    return serializeError(value);
  }
  if (typeof value === "string") {
    return maskCardNumbers(value);
  }
  return value;
}

/** A Postgres error code ("23505") or a Node one ("ECONNREFUSED"), when the error carries one. */
function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  return typeof error.code === "string" ? error.code : undefined;
}

/** Drizzle's failed query (it sets no `name`): carries the SQL and the values bound to it. */
function isFailedQuery(error: Error): boolean {
  return "query" in error && "params" in error;
}

/**
 * A failed query's message and stack start with "Failed query: <sql>\nparams: <values>": the values
 * are the rows being written (buyer address, ticket text, encrypted tokens). Such an error is
 * logged with the database error code and the stack frames only.
 */
function serializeError(error: Error): Record<string, unknown> {
  if (isFailedQuery(error)) {
    return serializeFailedQuery(error);
  }
  return {
    name: error.name,
    code: errorCode(error),
    details: providerDetails(error),
    message: error.message,
    stack: error.stack,
    cause: serializeCause(error.cause, 1),
  };
}

/** How many wrapped errors below the logged one are written: enough to reach a socket error. */
const CAUSE_DEPTH_LIMIT = 3;

/**
 * The error a failure wraps, down to the root (a refused fetch, a database error). Only its name,
 * code and message: the stack is the logged error's, and a failed query keeps its values out.
 */
function serializeCause(cause: unknown, depth: number): Record<string, unknown> | undefined {
  if (!(cause instanceof Error) || depth > CAUSE_DEPTH_LIMIT) {
    return undefined;
  }
  if (isFailedQuery(cause)) {
    const { name, code, message } = serializeFailedQuery(cause);
    return { name, code, message };
  }
  return {
    name: cause.name,
    code: errorCode(cause),
    details: providerDetails(cause),
    message: cause.message,
    cause: serializeCause(cause.cause, depth + 1),
  };
}

/** The AppError details that say what a provider answered; free-text `issues` may quote data. */
const PROVIDER_DETAIL_KEYS = ["status", "retryable", "causes", "listingEnded"] as const;

function providerDetails(error: Error): Record<string, unknown> | undefined {
  if (!("details" in error) || typeof error.details !== "object" || error.details === null) {
    return undefined;
  }
  const details: object = error.details;
  const kept = PROVIDER_DETAIL_KEYS.filter((key) => Object.hasOwn(details, key)).map((key) => [
    key,
    Reflect.get(details, key),
  ]);
  return kept.length === 0 ? undefined : Object.fromEntries(kept);
}

function serializeFailedQuery(error: Error): Record<string, unknown> {
  const frames = (error.stack ?? "")
    .split("\n")
    .filter((line) => line.trimStart().startsWith("at "));
  return {
    name: "DrizzleQueryError",
    code: errorCode(error.cause),
    message: "Falha na consulta ao banco (parâmetros omitidos)",
    stack: frames.join("\n"),
  };
}

/** A warning or error entry as written: `line` is the JSON already redacted. */
export interface ProblemLogEntry {
  readonly level: "warn" | "error";
  readonly event: string;
  readonly line: string;
}

/** Any info, warning or error entry as written, for the log history (admin "Registros"). */
export interface StoredLogEntry {
  readonly level: "info" | "warn" | "error";
  readonly event: string;
  /** When the entry was written (ISO 8601, UTC). */
  readonly time: string;
  /** The request's or job's trace number, when the entry was written inside one. */
  readonly traceId: string | null;
  /** The JSON line exactly as written to stdout or stderr, already redacted. */
  readonly line: string;
}

/** A group of listeners that never hears the entries its own listeners log while they run. */
class LogListeners<Entry> {
  readonly #listeners = new Set<(entry: Entry) => void>();
  #notifying = false;

  add(listener: (entry: Entry) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** A failing listener must never break the caller that was only logging. */
  notify(entry: Entry): void {
    if (this.#notifying || this.#listeners.size === 0) {
      return;
    }
    this.#notifying = true;
    try {
      for (const listener of this.#listeners) {
        notifyOne(listener, entry);
      }
    } finally {
      this.#notifying = false;
    }
  }
}

/** The error alerts and the problem recorder (admin "Problemas") listen side by side. */
const problemLogListeners = new LogListeners<ProblemLogEntry>();
/** The log history (admin "Registros"). */
const storedLogListeners = new LogListeners<StoredLogEntry>();

/** Hears every warning and error entry; returns the function that stops listening. */
export function addProblemLogListener(listener: (entry: ProblemLogEntry) => void): () => void {
  return problemLogListeners.add(listener);
}

/**
 * Hears every info, warning and error entry the logger writes (never debug); returns the function
 * that stops listening. A listener that logs while it runs is not heard again.
 */
export function addStoredLogListener(listener: (entry: StoredLogEntry) => void): () => void {
  return storedLogListeners.add(listener);
}

/** Reads the trace number of the request or job running now; none until one is installed. */
let readTraceId: () => string | undefined = () => undefined;

/**
 * Lets the logger stamp each entry with the running request's or job's trace number. The reader
 * lives apart (`log-trace.ts`) because it needs Node's async context, which pages never load.
 */
export function setLogTraceReader(reader: () => string | undefined): void {
  readTraceId = reader;
}

function notifyOne<Entry>(listener: (entry: Entry) => void, entry: Entry): void {
  try {
    listener(entry);
  } catch (error) {
    const failure = { level: "warn", event: "logger.listener_failed", error: String(error) };
    process.stderr.write(`${JSON.stringify(failure)}
`);
  }
}

/**
 * A field JSON cannot hold (a BigInt, a circular object such as a queue job) must not turn the
 * log call into a second error that hides the first: the entry is written without its fields.
 */
interface LogEnvelope {
  readonly level: LogLevel;
  readonly event: string;
  readonly time: string;
  readonly traceId?: string;
}

function serializedEntry(envelope: LogEnvelope, fields: LogFields): string {
  try {
    return JSON.stringify({ ...envelope, ...fields }, serializeValue);
  } catch (error) {
    return JSON.stringify({ ...envelope, unserializableFields: String(error) });
  }
}

function write(level: LogLevel, event: string, fields: LogFields): void {
  if (LEVEL_PRIORITY[level] < LEVEL_PRIORITY[minimumLevel()]) {
    return;
  }
  const time = new Date().toISOString();
  const traceId = readTraceId();
  const envelope = traceId === undefined ? { level, event, time } : { level, event, time, traceId };
  const line = serializedEntry(envelope, fields);
  if (level === "debug") {
    process.stdout.write(`${line}\n`);
    return;
  }
  storedLogListeners.notify({ level, event, time, traceId: traceId ?? null, line });
  if (level === "error" || level === "warn") {
    process.stderr.write(`${line}\n`);
    problemLogListeners.notify({ level, event, line });
    return;
  }
  process.stdout.write(`${line}\n`);
}

export const logger = {
  debug: (event: string, fields: LogFields = {}) => write("debug", event, fields),
  info: (event: string, fields: LogFields = {}) => write("info", event, fields),
  warn: (event: string, fields: LogFields = {}) => write("warn", event, fields),
  error: (event: string, fields: LogFields = {}) => write("error", event, fields),
};
