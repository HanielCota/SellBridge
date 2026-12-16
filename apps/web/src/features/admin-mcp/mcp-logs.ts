import type { ServerLogRow } from "@sellbridge/database/repositories";
import { PROBLEM_SERVICES } from "@sellbridge/shared/problem-areas";
import { redactProblemContext, scrubText } from "@sellbridge/shared/problem-capture";
import { SERVER_LOG_PERIODS } from "@sellbridge/shared/schemas";
import { STORED_LOG_LEVELS } from "@sellbridge/shared/server-logs";
import { z } from "zod";

export const MCP_DEFAULT_LOG_PAGE_SIZE = 25;
/** The "Registros" tab reads 50 lines a page; Claude gets no more than the team does. */
export const MCP_MAXIMUM_LOG_PAGE_SIZE = 50;

const LOG_CURSOR_PATTERN = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z_\d{1,18}$/;

export const listLogsInputSchema = z
  .object({
    period: z
      .enum(SERVER_LOG_PERIODS)
      .default("24h")
      .describe("Lines logged in the last hour, 24 hours or 7 days (lines are kept for 7 days)."),
    from: z.iso
      .datetime()
      .optional()
      .describe("Exact window start (ISO, UTC). Wins over period; use it around a problem's time."),
    until: z.iso.datetime().optional().describe("Exact window end (ISO, UTC), together with from."),
    level: z.enum(STORED_LOG_LEVELS).optional().describe("Only this level. Omit for every level."),
    service: z
      .enum(PROBLEM_SERVICES)
      .optional()
      .describe("web: the site; worker: the background jobs. Omit for both."),
    event: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional()
      .describe('Part of the event name, e.g. "order." for every order event.'),
    text: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .refine((text) => scrubText(text) === text, {
        message:
          "Não dá para buscar dado pessoal (e-mail, CPF, CNPJ, telefone, CEP ou chave) nos registros.",
      })
      .optional()
      .describe(
        "Part of the redacted text. A page may have no matches and still return a cursor for older lines.",
      ),
    trace: z
      .string()
      .regex(/^[0-9a-f]{16}$/)
      .optional()
      .describe("A trace id from another line, to follow one request or job."),
    cursor: z
      .string()
      .max(60)
      .regex(LOG_CURSOR_PATTERN)
      .optional()
      .describe("nextCursor from the previous page, to read older lines."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MCP_MAXIMUM_LOG_PAGE_SIZE)
      .default(MCP_DEFAULT_LOG_PAGE_SIZE)
      .describe(`Lines per page, 1 to ${MCP_MAXIMUM_LOG_PAGE_SIZE}.`),
  })
  .refine((input) => input.until === undefined || input.from !== undefined, {
    message: "Mande o início (from) junto com o fim (until).",
    path: ["until"],
  })
  .refine((input) => isWindowInOrder(input.from, input.until), {
    message: "O fim (until) precisa ser depois do início (from).",
    path: ["until"],
  });
export type ListLogsInput = z.output<typeof listLogsInputSchema>;

function isWindowInOrder(from: string | undefined, until: string | undefined): boolean {
  if (from === undefined || until === undefined) {
    return true;
  }
  return Date.parse(until) > Date.parse(from);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/**
 * A line can quote what a customer typed, so it leaves the site through the same redaction as a
 * problem's context; a line that is not a JSON object is scrubbed as plain text.
 */
export function redactLogLine(line: string): Record<string, unknown> | string {
  const parsed = parseLine(line);
  if (isPlainObject(parsed)) {
    return redactProblemContext(parsed);
  }
  return scrubText(line);
}

export function presentLogLine(row: ServerLogRow) {
  return {
    loggedAt: row.loggedAt.toISOString(),
    service: row.service,
    level: row.level,
    event: row.event,
    traceId: row.traceId,
    entry: redactLogLine(row.line),
  };
}

/** Search only the text the connector can return. The cursor still advances through source rows. */
export function presentLogLines(rows: readonly ServerLogRow[], text: string | undefined) {
  const lines = rows.map(presentLogLine);
  if (text === undefined) return lines;
  const needle = text.toLowerCase();
  return lines.filter(({ entry }) => JSON.stringify(entry).toLowerCase().includes(needle));
}
