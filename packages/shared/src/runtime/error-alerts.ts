import { BRAZIL_TIME_ZONE } from "../domain/brazil-time.ts";
import type { ProblemService } from "../domain/problem-areas.ts";
import { addProblemLogListener, logger, type ProblemLogEntry } from "./logger.ts";
import { hideAiServiceNames } from "./ai-service-names.ts";
import { captureProblem } from "./problem-capture.ts";

/**
 * Item 32.a: error-level logs posted to a chat webhook (Slack, Discord, Google Chat).
 *
 * A failure that keeps happening alerts once when it starts, at most once a day while it lasts,
 * and once when it has been quiet long enough to count as recovered (decision 2026-12-02).
 */
export interface ErrorAlertOptions {
  /** ALERT_WEBHOOK_URL; undefined keeps alerts off. */
  webhookUrl: string | undefined;
  /** Which process raised the error. */
  service: ProblemService;
  fetch?: typeof fetch;
  now?: () => number;
  /** A failure quiet for this long is over: the next one starts a new streak. */
  recoveryAfterMilliseconds?: number;
  /** How often a failure that is still happening is reported again. */
  reminderEveryMilliseconds?: number;
}

const HOUR_MILLISECONDS = 60 * 60 * 1000;
const DEFAULT_RECOVERY_AFTER_MILLISECONDS = 2 * HOUR_MILLISECONDS;
const DEFAULT_REMINDER_EVERY_MILLISECONDS = 24 * HOUR_MILLISECONDS;
const RECOVERY_SWEEP_EVERY_MILLISECONDS = 5 * 60 * 1000;
/** Flood guard: one event and queue never starts more alerts than this per window. */
const MAXIMUM_NEW_ALERTS_PER_EVENT = 5;
const NEW_ALERT_WINDOW_MILLISECONDS = 5 * 60 * 1000;
/** Bounds the memory: the streaks seen longest ago are dropped first. */
const MAXIMUM_TRACKED_STREAKS = 1000;
const DELIVERY_TIMEOUT_MILLISECONDS = 3000;
/** Discord refuses messages over 2000 characters; Slack and Google Chat accept more. */
const MAXIMUM_MESSAGE_LENGTH = 1900;

const BRAZIL_DATE_TIME = new Intl.DateTimeFormat("pt-BR", {
  timeZone: BRAZIL_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/** One failure (same thing, same cause) that keeps happening. */
interface FailureStreak {
  readonly event: string;
  readonly groupKey: string;
  readonly firstSeenAt: number;
  readonly lastSeenAt: number;
  readonly occurrences: number;
  /** When it was last posted; null while the flood guard held its first alert back. */
  readonly alertedAt: number | null;
  readonly lastLine: string;
}

/**
 * Log lines can carry text a customer or a provider chose. Slack and Google Chat read `<...>` as
 * mentions and links, so those characters go out escaped; Discord mentions are off per message.
 */
function asPlainChatText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function chatMessage(header: string, line: string): string {
  const text = asPlainChatText(hideAiServiceNames(`${header}\n${line}`));
  if (text.length <= MAXIMUM_MESSAGE_LENGTH) {
    return text;
  }
  return `${text.slice(0, MAXIMUM_MESSAGE_LENGTH - 1)}…`;
}

function streakSummary(streak: FailureStreak): string {
  const since = BRAZIL_DATE_TIME.format(new Date(streak.firstSeenAt));
  return `desde ${since}, ${streak.occurrences} vezes`;
}

function firstAlertText(service: string, streak: FailureStreak): string {
  return chatMessage(`[SellBridge ${service}] erro: ${streak.event}`, streak.lastLine);
}

function reminderText(service: string, streak: FailureStreak): string {
  const header = `[SellBridge ${service}] ainda com erro: ${streak.event} (${streakSummary(streak)})`;
  return chatMessage(header, streak.lastLine);
}

function recoveryText(service: string, streak: FailureStreak, quietMilliseconds: number): string {
  const quietHours = Math.round(quietMilliseconds / HOUR_MILLISECONDS);
  const header = `[SellBridge ${service}] voltou a funcionar: ${streak.event} (sem erro há ${quietHours} h; falhou ${streakSummary(streak)})\nÚltimo erro:`;
  return chatMessage(header, streak.lastLine);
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

/**
 * Every queue logs its failures under the same events ("worker.error", "job.failed_final"), so
 * the flood guard counts per event and queue: one queue's failures never hide another's.
 */
function groupKeyOf(entry: ProblemLogEntry): string {
  const queue = loggedQueue(entry.line);
  return queue === undefined ? entry.event : `${entry.event}:${queue}`;
}

/**
 * The same thing failing for the same cause: the Problemas fingerprint (event, the error or
 * reason with ids and numbers aside, and the `problemKey` naming the store or supplier).
 */
function streakKeyOf(entry: ProblemLogEntry, service: ProblemService, groupKey: string): string {
  const problem = captureProblem(entry, service, new Date(0));
  if (problem === null) {
    return groupKey;
  }
  return `${groupKey}|${problem.fingerprint}`;
}

function oldestStreakKey(streaks: ReadonlyMap<string, FailureStreak>): string | undefined {
  let oldest: { key: string; seenAt: number } | undefined;
  for (const [key, streak] of streaks) {
    if (oldest === undefined || streak.lastSeenAt < oldest.seenAt) {
      oldest = { key, seenAt: streak.lastSeenAt };
    }
  }
  return oldest?.key;
}

interface AlertState {
  readonly service: ProblemService;
  readonly now: () => number;
  readonly recoveryAfter: number;
  readonly reminderEvery: number;
  readonly send: (text: string) => void;
  readonly streaks: Map<string, FailureStreak>;
  readonly recentAlertsByGroup: Map<string, number[]>;
}

function takeAlertSlot(state: AlertState, groupKey: string, current: number): boolean {
  const recent = (state.recentAlertsByGroup.get(groupKey) ?? []).filter(
    (sentAt) => current - sentAt < NEW_ALERT_WINDOW_MILLISECONDS,
  );
  if (recent.length >= MAXIMUM_NEW_ALERTS_PER_EVENT) {
    state.recentAlertsByGroup.set(groupKey, recent);
    return false;
  }
  state.recentAlertsByGroup.set(groupKey, [...recent, current]);
  return true;
}

function endStreak(state: AlertState, key: string, streak: FailureStreak, current: number): void {
  state.streaks.delete(key);
  // A single failure that never came back is not news; only a repeated one reports recovery.
  if (streak.alertedAt === null || streak.occurrences < 2) {
    return;
  }
  state.send(recoveryText(state.service, streak, current - streak.lastSeenAt));
}

function sweepRecovered(state: AlertState): void {
  const current = state.now();
  for (const [key, streak] of state.streaks) {
    if (current - streak.lastSeenAt >= state.recoveryAfter) {
      endStreak(state, key, streak, current);
    }
  }
  if (state.recentAlertsByGroup.size > MAXIMUM_TRACKED_STREAKS) {
    state.recentAlertsByGroup.clear();
  }
}

function makeRoomForStreak(state: AlertState): void {
  if (state.streaks.size < MAXIMUM_TRACKED_STREAKS) {
    return;
  }
  const oldest = oldestStreakKey(state.streaks);
  if (oldest !== undefined) {
    state.streaks.delete(oldest);
  }
}

/** The streak after this failure: a new one, or the ongoing one seen once more. */
function observeFailure(
  state: AlertState,
  key: string,
  entry: ProblemLogEntry,
  current: number,
): FailureStreak {
  const existing = state.streaks.get(key);
  if (existing !== undefined && current - existing.lastSeenAt >= state.recoveryAfter) {
    endStreak(state, key, existing, current);
  }
  const ongoing = state.streaks.get(key);
  if (ongoing !== undefined) {
    return {
      ...ongoing,
      lastSeenAt: current,
      occurrences: ongoing.occurrences + 1,
      lastLine: entry.line,
    };
  }
  makeRoomForStreak(state);
  return {
    event: entry.event,
    groupKey: groupKeyOf(entry),
    firstSeenAt: current,
    lastSeenAt: current,
    occurrences: 1,
    alertedAt: null,
    lastLine: entry.line,
  };
}

/** The alert this streak is due, if any: its first one, or the daily reminder. */
function dueAlert(state: AlertState, streak: FailureStreak, current: number): string | null {
  if (streak.alertedAt === null) {
    const allowed = takeAlertSlot(state, streak.groupKey, current);
    return allowed ? firstAlertText(state.service, streak) : null;
  }
  if (current - streak.alertedAt < state.reminderEvery) {
    return null;
  }
  return reminderText(state.service, streak);
}

function recordFailure(state: AlertState, entry: ProblemLogEntry): void {
  const current = state.now();
  const key = streakKeyOf(entry, state.service, groupKeyOf(entry));
  const streak = observeFailure(state, key, entry, current);
  const alert = dueAlert(state, streak, current);
  if (alert === null) {
    state.streaks.set(key, streak);
    return;
  }
  state.streaks.set(key, { ...streak, alertedAt: current });
  state.send(alert);
}

/** Starts posting error logs to the webhook; returns the function that stops it. */
export function installErrorAlerts(options: ErrorAlertOptions): () => void {
  const { webhookUrl } = options;
  if (webhookUrl === undefined) {
    return () => undefined;
  }
  const fetchImplementation = options.fetch ?? fetch;
  const state: AlertState = {
    service: options.service,
    now: options.now ?? Date.now,
    recoveryAfter: options.recoveryAfterMilliseconds ?? DEFAULT_RECOVERY_AFTER_MILLISECONDS,
    reminderEvery: options.reminderEveryMilliseconds ?? DEFAULT_REMINDER_EVERY_MILLISECONDS,
    send: (text) => {
      void deliver(fetchImplementation, webhookUrl, text);
    },
    streaks: new Map(),
    recentAlertsByGroup: new Map(),
  };

  const stopListening = addProblemLogListener((entry) => {
    if (entry.level !== "error") {
      return;
    }
    recordFailure(state, entry);
  });
  const sweepTimer = setInterval(() => sweepRecovered(state), RECOVERY_SWEEP_EVERY_MILLISECONDS);
  sweepTimer.unref();

  return () => {
    clearInterval(sweepTimer);
    stopListening();
  };
}
