const MAXIMUM_SUMMARY_LENGTH = 160;
const MEGABYTE = 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsedLine(line: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(line);
    return isRecord(parsed) ? parsed : null;
  } catch {
    // A line longer than the history keeps is cut, and a cut line is no longer JSON.
    return null;
  }
}

function textOf(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") {
    return value;
  }
  if (isRecord(value) && typeof value.message === "string" && value.message.trim() !== "") {
    return value.message;
  }
  return null;
}

function shortened(text: string): string {
  if (text.length <= MAXIMUM_SUMMARY_LENGTH) {
    return text;
  }
  return `${text.slice(0, MAXIMUM_SUMMARY_LENGTH - 1)}…`;
}

/** The entry's message in one line: the reason given to people, else the error's, else none. */
export function serverLogSummary(line: string): string | null {
  const fields = parsedLine(line);
  if (fields === null) {
    return null;
  }
  for (const key of ["reason", "error", "diagnostic", "cause", "message"]) {
    const text = textOf(fields[key]);
    if (text !== null) {
      return shortened(text);
    }
  }
  return null;
}

/** The whole entry, indented to read or copy; a cut line is shown as it is. */
export function serverLogDetails(line: string): string {
  const fields = parsedLine(line);
  return fields === null ? line : JSON.stringify(fields, null, 2);
}

/** "12 MB", "0,4 MB": the history's room in the unit the cap is written in. */
export function megabytesLabel(bytes: number): string {
  const megabytes = bytes / MEGABYTE;
  const digits = megabytes < 1 ? 1 : 0;
  return `${megabytes.toLocaleString("pt-BR", { maximumFractionDigits: digits })} MB`;
}
