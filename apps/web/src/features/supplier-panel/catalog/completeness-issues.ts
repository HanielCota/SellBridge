import type { CompletenessIssue } from "@sellbridge/shared/supplier-panel-catalog-completeness";

/** A field already listed as blocking is not repeated among the improvements. */
export function withoutBlocking(
  issues: readonly CompletenessIssue[],
  blocking: readonly CompletenessIssue[],
): CompletenessIssue[] {
  const blockingFields = new Set(blocking.map((issue) => issue.field));
  return issues.filter((issue) => !blockingFields.has(issue.field));
}
