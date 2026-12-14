import { notFoundError } from "@sellbridge/shared/errors";
import { and, desc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import type { Database, DatabaseExecutor } from "../client.ts";
import { adminMcpKeys, adminMcpRateLimits, user } from "../schema/index.ts";

export interface AdminMcpKeySummary {
  id: string;
  name: string;
  prefix: string;
  createdByUserId: string;
  createdByName: string;
  lastUsedAt: Date | null;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface NewAdminMcpKey {
  name: string;
  prefix: string;
  secretHash: string;
  createdByUserId: string;
  expiresAt: Date;
}

/** The team's keys are few; the list stops here so it never grows without bound. */
const MAXIMUM_LISTED_KEYS = 100;

const summaryColumns = {
  id: adminMcpKeys.id,
  name: adminMcpKeys.name,
  prefix: adminMcpKeys.prefix,
  createdByUserId: adminMcpKeys.createdByUserId,
  createdByName: user.name,
  lastUsedAt: adminMcpKeys.lastUsedAt,
  expiresAt: adminMcpKeys.expiresAt,
  revokedAt: adminMcpKeys.revokedAt,
  createdAt: adminMcpKeys.createdAt,
};

export async function createAdminMcpKey(
  database: DatabaseExecutor,
  key: NewAdminMcpKey,
): Promise<{ id: string; prefix: string }> {
  const [created] = await database
    .insert(adminMcpKeys)
    .values(key)
    .returning({ id: adminMcpKeys.id, prefix: adminMcpKeys.prefix });
  if (created === undefined) {
    throw new Error("Could not store the admin MCP key");
  }
  return created;
}

/** Every admin's keys, newest first, revoked and expired ones included. */
export async function listAdminMcpKeys(database: DatabaseExecutor): Promise<AdminMcpKeySummary[]> {
  return database
    .select(summaryColumns)
    .from(adminMcpKeys)
    .innerJoin(user, eq(user.id, adminMcpKeys.createdByUserId))
    .orderBy(desc(adminMcpKeys.createdAt))
    .limit(MAXIMUM_LISTED_KEYS);
}

/** Any admin may revoke any team key; an unknown or already revoked key is reported as not found. */
export async function revokeAdminMcpKey(
  database: Database,
  input: { id: string; revokedByUserId: string; now: Date },
): Promise<void> {
  const revoked = await database
    .update(adminMcpKeys)
    .set({ revokedAt: input.now, revokedByUserId: input.revokedByUserId })
    .where(and(eq(adminMcpKeys.id, input.id), isNull(adminMcpKeys.revokedAt)))
    .returning({ id: adminMcpKeys.id });
  if (revoked.length === 0) {
    throw notFoundError("Esta chave não existe ou já foi revogada. Atualize a página.");
  }
}

export interface ActiveAdminMcpKey {
  id: string;
  prefix: string;
  createdByUserId: string;
  creatorRole: string | null;
  creatorBanned: boolean;
}

/**
 * The key behind a secret hash while it is neither revoked nor expired, with its creator's role:
 * the caller re-checks on every request that the creator is still an admin.
 */
export async function findActiveAdminMcpKey(
  database: Database,
  secretHash: string,
  now: Date,
): Promise<ActiveAdminMcpKey | null> {
  const [found] = await database
    .select({
      id: adminMcpKeys.id,
      prefix: adminMcpKeys.prefix,
      createdByUserId: adminMcpKeys.createdByUserId,
      creatorRole: user.role,
      creatorBanned: sql<boolean>`coalesce(${user.banned}, false)`,
    })
    .from(adminMcpKeys)
    .innerJoin(user, eq(user.id, adminMcpKeys.createdByUserId))
    .where(
      and(
        eq(adminMcpKeys.secretHash, secretHash),
        isNull(adminMcpKeys.revokedAt),
        gt(adminMcpKeys.expiresAt, now),
      ),
    );
  return found ?? null;
}

const LAST_USED_PRECISION_MILLISECONDS = 60_000;

/** Records use at most once a minute per key. */
export async function touchAdminMcpKey(database: Database, id: string, now: Date): Promise<void> {
  const staleBefore = new Date(now.getTime() - LAST_USED_PRECISION_MILLISECONDS);
  await database
    .update(adminMcpKeys)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(adminMcpKeys.id, id),
        or(isNull(adminMcpKeys.lastUsedAt), lt(adminMcpKeys.lastUsedAt, staleBefore)),
      ),
    );
}

/** Counts one request in the key's current window and returns the total so far. */
export async function countAdminMcpRequest(
  database: Database,
  keyId: string,
  windowStart: Date,
): Promise<number> {
  const [row] = await database
    .insert(adminMcpRateLimits)
    .values({ keyId, windowStart, requests: 1 })
    .onConflictDoUpdate({
      target: [adminMcpRateLimits.keyId, adminMcpRateLimits.windowStart],
      set: { requests: sql`${adminMcpRateLimits.requests} + 1` },
    })
    .returning({ requests: adminMcpRateLimits.requests });
  await database
    .delete(adminMcpRateLimits)
    .where(
      and(eq(adminMcpRateLimits.keyId, keyId), lt(adminMcpRateLimits.windowStart, windowStart)),
    );
  return row?.requests ?? 1;
}
