import {
  createAdminMcpKey,
  listAdminMcpKeys,
  revokeAdminMcpKey,
} from "@sellbridge/database/repositories";
import { conflictError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { database } from "@/lib/server/database";
import { generateMcpKeySecret } from "./mcp-key-secret.server";
import {
  type CreateMcpKeyInput,
  MAX_ACTIVE_MCP_KEYS_PER_ADMIN,
  mcpKeyExpiration,
  mcpKeyStatus,
  type McpKeyView,
} from "./mcp-keys";

export async function listTeamMcpKeys(now: Date): Promise<McpKeyView[]> {
  const keys = await listAdminMcpKeys(database);
  return keys.map((key) => ({ ...key, status: mcpKeyStatus(key, now) }));
}

/** Creates a key and returns its secret this one time; it is never stored or shown again. */
export async function issueMcpKey(input: {
  userId: string;
  request: CreateMcpKeyInput;
  now: Date;
}): Promise<{ secret: string }> {
  const { userId, request, now } = input;
  const keys = await listTeamMcpKeys(now);
  const activeOfAdmin = keys.filter(
    (key) => key.createdByUserId === userId && key.status === "active",
  ).length;
  if (activeOfAdmin >= MAX_ACTIVE_MCP_KEYS_PER_ADMIN) {
    throw conflictError(
      `Você já tem ${MAX_ACTIVE_MCP_KEYS_PER_ADMIN} chaves ativas. Revogue uma que não usa mais para criar outra.`,
    );
  }
  const generated = generateMcpKeySecret();
  const created = await createAdminMcpKey(database, {
    name: request.name.trim(),
    prefix: generated.prefix,
    secretHash: generated.secretHash,
    createdByUserId: userId,
    expiresAt: mcpKeyExpiration(now),
  });
  logger.info("admin_mcp.key_created", { adminMcpKeyId: created.id, keyPrefix: created.prefix });
  return { secret: generated.secret };
}

export async function revokeTeamMcpKey(input: {
  userId: string;
  adminMcpKeyId: string;
  now: Date;
}): Promise<void> {
  await revokeAdminMcpKey(database, {
    id: input.adminMcpKeyId,
    revokedByUserId: input.userId,
    now: input.now,
  });
  logger.info("admin_mcp.key_revoked", { adminMcpKeyId: input.adminMcpKeyId });
}
