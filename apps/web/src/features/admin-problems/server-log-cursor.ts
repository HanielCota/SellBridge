import type { ServerLogPage } from "@sellbridge/database/repositories";

type ServerLogCursor = NonNullable<ServerLogPage["nextCursor"]>;

/** The list's page cursor as one URL-safe string: "<logged at ISO time>_<id>". */
export function encodeServerLogCursor(cursor: ServerLogCursor | null): string | null {
  if (cursor === null) {
    return null;
  }
  return `${cursor.loggedAt.toISOString()}_${cursor.id}`;
}

/** Undefined when there is no cursor; throws on one that does not read as a date and an id. */
export function decodeServerLogCursor(value: string | undefined): ServerLogCursor | undefined {
  if (value === undefined) {
    return undefined;
  }
  const separator = value.lastIndexOf("_");
  const loggedAt = new Date(value.slice(0, separator));
  const id = Number(value.slice(separator + 1));
  if (separator <= 0 || Number.isNaN(loggedAt.getTime()) || !Number.isSafeInteger(id)) {
    throw new RangeError(`Invalid server log cursor: ${value.slice(0, 80)}`);
  }
  return { loggedAt, id };
}
