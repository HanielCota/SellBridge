import { addProblemLogListener, logger, type ProblemLogEntry } from "./logger.ts";

/** Item 32.a: error-level logs posted to a chat webhook (Slack, Discord, Google Chat). */
export interface ErrorAlertOptions {
  /** ALERT_WEBHOOK_URL; undefined keeps alerts off. */
  webhookUrl: string | undefined;
  /** Which process raised the error ("web", "worker"). */
  service: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** How long the same event stays quiet after an alert. */
  cooldownMilliseconds?: number;
}

const DEFAULT_COOLDOWN_MILLISECONDS = 5 * 60 * 1000;
const DELIVERY_TIMEOUT_MILLISECONDS = 3000;
/** Discord refuses messages over 2000 characters; Slack and Google Chat accept more. */
const MAXIMUM_MESSAGE_LENGTH = 1900;

interface EventWindow {
  sentAt: number;
  repeats: number;
}

/**
 * Log lines can carry text a customer or a provider chose. Slack and Google Chat read `<...>` as
 * mentions and links, so those characters go out escaped; Discord mentions are off per message.
 */
function asPlainChatText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function alertText(service: string, entry: ProblemLogEntry, repeats: number): string {
  const header = `[SellBridge ${service}] erro: ${entry.event}`;
  const repeated = repeats > 0 ? ` (+${repeats} repetições desde o último alerta)` : "";
  const text = asPlainChatText(`${header}${repeated}\n${entry.line}`);
  if (text.length <= MAXIMUM_MESSAGE_LENGTH) {
    return text;
  }
  return `${text.slice(0, MAXIMUM_MESSAGE_LENGTH - 1)}…`;
}

/**
 * Best effort and never retried: a repeated alert is noise, and a slow webhook must not hold
 * the request or job that logged the error. Failures are a warning, so they never alert again.
 */
async function deliver(fetchImplementation: typeof fetch, url: string, text: string) {
  try {
    const response = await fetchImplementation(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // Slack and Google Chat read `text`; Discord reads `content` and `allowed_mentions`.
      body: JSON.stringify({ text, content: text, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MILLISECONDS),
    });
    if (!response.ok) {
      logger.warn("alerts.delivery_failed", { status: response.status });
    }
  } catch (error) {
    logger.warn("alerts.delivery_failed", { error });
  }
}

/**
 * Every queue logs its failures under the same events ("worker.error", "job.failed_final"), so the
 * quiet window is per event and queue: an alert from one queue does not hide another's failures.
 */
function alertKey(entry: ProblemLogEntry): string {
  const queue = loggedQueue(entry.line);
  return queue === undefined ? entry.event : `${entry.event}:${queue}`;
}

function loggedQueue(line: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== "object" || parsed === null || !("queue" in parsed)) {
      return undefined;
    }
    return typeof parsed.queue === "string" ? parsed.queue : undefined;
  } catch {
    // The logger always writes JSON; a line that is not still alerts, under its event alone.
    return undefined;
  }
}

/** Starts posting error logs to the webhook; returns the function that stops it. */
export function installErrorAlerts(options: ErrorAlertOptions): () => void {
  const { webhookUrl } = options;
  if (webhookUrl === undefined) {
    return () => undefined;
  }
  const fetchImplementation = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const cooldown = options.cooldownMilliseconds ?? DEFAULT_COOLDOWN_MILLISECONDS;
  const windows = new Map<string, EventWindow>();

  return addProblemLogListener((entry) => {
    if (entry.level !== "error") {
      return;
    }
    const current = now();
    const key = alertKey(entry);
    const window = windows.get(key);
    if (window !== undefined && current - window.sentAt < cooldown) {
      windows.set(key, { ...window, repeats: window.repeats + 1 });
      return;
    }
    windows.set(key, { sentAt: current, repeats: 0 });
    const text = alertText(options.service, entry, window?.repeats ?? 0);
    void deliver(fetchImplementation, webhookUrl, text);
  });
}
