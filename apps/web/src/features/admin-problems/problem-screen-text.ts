import type { ProblemDetail } from "@sellbridge/database/repositories";
import { hideAiServiceNames } from "@sellbridge/shared/ai-service-names";

/**
 * The stored message without AI service names: rows saved before they were hidden at capture
 * still carry them, and the screen must not show them.
 */
export function withScreenMessage<Problem extends { message: string }>(problem: Problem): Problem {
  return { ...problem, message: hideAiServiceNames(problem.message) };
}

/** The log event, the ids and the stored fields as indented JSON, for the developer to read or copy. */
export function technicalDetailsOf(
  problem: ProblemDetail,
  context: Record<string, unknown>,
): string {
  const details = {
    event: problem.event,
    tenantId: problem.tenantId,
    storeConnectionId: problem.storeConnectionId,
    listingTargetId: problem.listingTargetId,
    context,
  };
  return hideAiServiceNames(JSON.stringify(details, null, 2));
}
