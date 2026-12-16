import { hasStaffPermission } from "@sellbridge/shared/staff-access";

/** Requests per Claude key per minute: a conversation reads a few pages, not hundreds. */
export const MCP_REQUESTS_PER_MINUTE = 60;
export const MCP_RATE_WINDOW_MILLISECONDS = 60_000;

export interface McpKeyHolder {
  creatorRole: string | null;
  creatorBanned: boolean;
}

/**
 * A key works only while the admin who made it may still read the problems: removing the admin
 * role or blocking the account turns off every Claude key they made.
 */
export function isMcpKeyHolderAllowed(holder: McpKeyHolder): boolean {
  if (holder.creatorBanned) {
    return false;
  }
  return hasStaffPermission(holder.creatorRole, "audit.view");
}

export function mcpRateWindowStart(now: Date): Date {
  return new Date(
    Math.floor(now.getTime() / MCP_RATE_WINDOW_MILLISECONDS) * MCP_RATE_WINDOW_MILLISECONDS,
  );
}

/** Null while the key is within its budget; otherwise the seconds until the window resets. */
export function mcpRetryAfterSeconds(requestsInWindow: number, now: Date): number | null {
  if (requestsInWindow <= MCP_REQUESTS_PER_MINUTE) {
    return null;
  }
  const windowEnd = mcpRateWindowStart(now).getTime() + MCP_RATE_WINDOW_MILLISECONDS;
  return Math.max(1, Math.ceil((windowEnd - now.getTime()) / 1000));
}
