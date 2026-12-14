import { getProblemEvent, listProblemEvents } from "@sellbridge/database/repositories";
import { PROBLEM_PERIOD_HOURS } from "@sellbridge/shared/schemas";
import { database } from "@/lib/server/database";
import { decodeProblemCursor, encodeProblemCursor } from "@/features/admin-problems/problem-cursor";
import {
  type ListProblemsInput,
  presentProblemDetail,
  presentProblemSummary,
} from "./mcp-problem-presenter";

const HOUR_MILLISECONDS = 60 * 60 * 1000;

export async function listProblemsForClaude(input: ListProblemsInput, now: Date) {
  const since = new Date(now.getTime() - PROBLEM_PERIOD_HOURS[input.period] * HOUR_MILLISECONDS);
  const page = await listProblemEvents(database, {
    status: input.status,
    area: input.area,
    since,
    cursor: decodeProblemCursor(input.cursor),
    limit: input.limit,
  });
  return {
    problems: page.items.map(presentProblemSummary),
    nextCursor: encodeProblemCursor(page.nextCursor),
  };
}

/** Null when the problem does not exist or was pruned after 30 days unseen. */
export async function getProblemForClaude(problemId: string) {
  const problem = await getProblemEvent(database, problemId);
  if (problem === null) {
    return null;
  }
  return presentProblemDetail(problem);
}
