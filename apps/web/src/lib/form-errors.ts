/** The part of a Zod issue a form needs to show it under a field. */
export interface FieldIssue {
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

export interface FieldErrorOptions<TIssue extends FieldIssue> {
  /** The form field an issue belongs to; null drops the issue. Defaults to the top path key. */
  readonly fieldOf?: (issue: TIssue) => string | null;
  /** The text shown for an issue. Defaults to the issue's own message. */
  readonly messageOf?: (issue: TIssue) => string;
}

function topField(issue: FieldIssue): string {
  return String(issue.path[0] ?? "");
}

function messageOfIssue(issue: FieldIssue): string {
  return issue.message;
}

/** Schema issues as one message per field: the first issue of each field wins. */
export function firstErrorByField<TIssue extends FieldIssue>(
  issues: readonly TIssue[],
  options: FieldErrorOptions<TIssue> = {},
): Record<string, string> {
  const { fieldOf = topField, messageOf = messageOfIssue } = options;
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const field = fieldOf(issue);
    if (field === null || errors[field] !== undefined) {
      continue;
    }
    errors[field] = messageOf(issue);
  }
  return errors;
}

/** Schema issues as every message of each field, in the order the schema reported them. */
export function allErrorsByField<TIssue extends FieldIssue>(
  issues: readonly TIssue[],
  options: FieldErrorOptions<TIssue> = {},
): Record<string, string[]> {
  const { fieldOf = topField, messageOf = messageOfIssue } = options;
  const errors: Record<string, string[]> = {};
  for (const issue of issues) {
    const field = fieldOf(issue);
    if (field === null) {
      continue;
    }
    errors[field] = [...(errors[field] ?? []), messageOf(issue)];
  }
  return errors;
}
