import { randomBytes } from "node:crypto";
import { hashApiKeySecret } from "@/features/public-api/api-key-secret.server";

/**
 * Its own prefix, so a Claude key is never accepted by `/api/v1` or `/api/dev/v1` and their keys
 * are never accepted by `/api/mcp`.
 */
export const MCP_KEY_PREFIX = "sb_mcp_";
const VISIBLE_CHARACTERS = MCP_KEY_PREFIX.length + 6;
const RANDOM_BYTES = 32;

export interface GeneratedMcpKeySecret {
  /** Shown to the admin once; never stored. */
  secret: string;
  prefix: string;
  secretHash: string;
}

export function generateMcpKeySecret(): GeneratedMcpKeySecret {
  const secret = `${MCP_KEY_PREFIX}${randomBytes(RANDOM_BYTES).toString("base64url")}`;
  return {
    secret,
    prefix: secret.slice(0, VISIBLE_CHARACTERS),
    secretHash: hashApiKeySecret(secret),
  };
}

/**
 * Looked up by its SHA-256 through a unique index, never compared as text, so the response time
 * says nothing about how much of a guessed key was right.
 */
export function hashMcpKeySecret(secret: string): string {
  return hashApiKeySecret(secret);
}

/** `Authorization: Bearer sb_mcp_...`; anything else is treated as no key. */
export function readMcpBearerSecret(headers: Headers): string | null {
  const header = headers.get("authorization");
  if (header === null) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  const secret = match?.[1];
  if (secret === undefined || !secret.startsWith(MCP_KEY_PREFIX)) {
    return null;
  }
  return secret;
}
