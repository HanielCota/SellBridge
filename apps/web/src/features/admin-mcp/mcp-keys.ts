import type { AdminMcpKeySummary } from "@sellbridge/database/repositories";
import { freeText } from "@sellbridge/shared/schemas";
import { z } from "zod";

/** Per admin: one per computer or Claude account is plenty; old ones are revoked first. */
export const MAX_ACTIVE_MCP_KEYS_PER_ADMIN = 5;

/** Decision of 13/12/2026: every Claude key lasts 90 days; a new one is made after that. */
export const MCP_KEY_VALIDITY_DAYS = 90;
const DAY_MILLISECONDS = 86_400_000;

export const createMcpKeyInputSchema = z.object({
  name: freeText()
    .trim()
    .min(1, "Dê um nome para a chave, por exemplo “Claude do Guilherme”")
    .max(60, "Use até 60 caracteres"),
});
export type CreateMcpKeyInput = z.input<typeof createMcpKeyInputSchema>;

export function mcpKeyExpiration(now: Date): Date {
  return new Date(now.getTime() + MCP_KEY_VALIDITY_DAYS * DAY_MILLISECONDS);
}

export type McpKeyStatus = "active" | "revoked" | "expired";

export const MCP_KEY_STATUS_LABELS: Record<McpKeyStatus, string> = {
  active: "Ativa",
  revoked: "Revogada",
  expired: "Vencida",
};

/** Revocation wins over expiration: it was a deliberate act. */
export function mcpKeyStatus(
  key: { revokedAt: Date | null; expiresAt: Date },
  now: Date,
): McpKeyStatus {
  if (key.revokedAt !== null) {
    return "revoked";
  }
  if (key.expiresAt.getTime() <= now.getTime()) {
    return "expired";
  }
  return "active";
}

/** A key as the page shows it, with its status decided by the server's clock. */
export type McpKeyView = AdminMcpKeySummary & { status: McpKeyStatus };

/** The address Claude connects to, shown next to the key. */
export function mcpConnectorUrl(origin: string): string {
  return `${origin}/api/mcp`;
}
