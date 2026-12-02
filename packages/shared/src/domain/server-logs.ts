/**
 * The server log history (admin "Problemas" → "Registros", decision of 01/12/2026): every info,
 * warning and error entry of the web app and the worker, kept 7 days within 300 MB.
 */

/** The levels kept; debug never reaches the history. */
export const STORED_LOG_LEVELS = ["info", "warn", "error"] as const;

export type StoredLogLevel = (typeof STORED_LOG_LEVELS)[number];

export const STORED_LOG_LEVEL_LABELS: Readonly<Record<StoredLogLevel, string>> = {
  info: "Informação",
  warn: "Aviso",
  error: "Erro",
};

/** Entries older than this are deleted every hour. */
export const SERVER_LOG_RETENTION_DAYS = 7;

/** The history never holds more than this (rows and indexes); the oldest entries go first. */
export const SERVER_LOG_MAXIMUM_BYTES = 300 * 1024 * 1024;

/** Past this share of the cap, one alert a day tells the team the history is getting full. */
export const SERVER_LOG_ALERT_SHARE = 0.8;

/** A longer line is cut: one entry must never take the room of thousands. */
export const SERVER_LOG_MAXIMUM_LINE_LENGTH = 8000;
