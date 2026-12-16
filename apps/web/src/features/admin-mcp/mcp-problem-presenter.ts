import type { ProblemDetail, ProblemListItem } from "@sellbridge/database/repositories";
import { PROBLEM_AREA_LABELS, PROBLEM_AREAS } from "@sellbridge/shared/problem-areas";
import { redactProblemContext, scrubText } from "@sellbridge/shared/problem-capture";
import { PROBLEM_PERIODS } from "@sellbridge/shared/schemas";
import { z } from "zod";
import { problemTitle } from "@/features/admin-problems/problem-titles";

export const MCP_DEFAULT_PAGE_SIZE = 25;
/** Past this a page stops: Claude asks for the next one with the cursor. */
export const MCP_MAXIMUM_PAGE_SIZE = 50;

const PROBLEM_CURSOR_PATTERN = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z_[0-9a-f-]{36}$/i;

export const listProblemsInputSchema = z.object({
  status: z
    .enum(["open", "resolved", "all"])
    .default("open")
    .describe("open: still waiting for the team; resolved: marked as fixed; all: both."),
  area: z
    .enum(PROBLEM_AREAS)
    .optional()
    .describe("Where in the product it happened. Omit for every area."),
  period: z
    .enum(PROBLEM_PERIODS)
    .default("7d")
    .describe("Only problems seen in the last 24 hours, 7 days or 30 days."),
  cursor: z
    .string()
    .max(80)
    .regex(PROBLEM_CURSOR_PATTERN)
    .optional()
    .describe("nextCursor from the previous page, to read the next one."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MCP_MAXIMUM_PAGE_SIZE)
    .default(MCP_DEFAULT_PAGE_SIZE)
    .describe(`Problems per page, 1 to ${MCP_MAXIMUM_PAGE_SIZE}.`),
});
export type ListProblemsInput = z.output<typeof listProblemsInputSchema>;

export const getProblemInputSchema = z.object({
  problemId: z.uuid().describe("The id of a problem from list_problems."),
});

/**
 * Text that leaves the site goes through the capture-time scrub again: rows stored before a rule
 * existed must not carry e-mails, documents, tokens or query strings out.
 */
function safeText(text: string): string {
  return scrubText(text);
}

export function presentProblemSummary(problem: ProblemListItem) {
  const message = safeText(problem.message);
  return {
    id: problem.id,
    title: problemTitle({ event: problem.event, message }),
    area: problem.area,
    areaLabel: PROBLEM_AREA_LABELS[problem.area],
    service: problem.service,
    event: problem.event,
    message,
    occurrences: problem.occurrences,
    firstSeenAt: problem.firstSeenAt.toISOString(),
    lastSeenAt: problem.lastSeenAt.toISOString(),
    resolved: problem.resolvedAt !== null,
    resolvedAt: problem.resolvedAt?.toISOString() ?? null,
    accountName: problem.accountName === null ? null : safeText(problem.accountName),
    storeName: problem.storeName === null ? null : safeText(problem.storeName),
  };
}

export function presentProblemDetail(problem: ProblemDetail) {
  return {
    ...presentProblemSummary(problem),
    tenantId: problem.tenantId,
    storeConnectionId: problem.storeConnectionId,
    listingTargetId: problem.listingTargetId,
    context: redactProblemContext(problem.context),
  };
}
