import { and, asc, desc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database, DatabaseExecutor } from "../client.ts";
import {
  developerApiKeys,
  partnerAccounts,
  partnerWebhookDeliveries,
  partnerWebhookEndpoints,
} from "../schema/index.ts";

export interface PartnerWebhookEndpoint {
  id: string;
  url: string;
  createdAt: Date;
}

const endpointColumns = {
  id: partnerWebhookEndpoints.id,
  url: partnerWebhookEndpoints.url,
  createdAt: partnerWebhookEndpoints.createdAt,
};

export async function findPartnerWebhookEndpoint(
  database: DatabaseExecutor,
  developerApiKeyId: string,
): Promise<PartnerWebhookEndpoint | null> {
  const [row] = await database
    .select(endpointColumns)
    .from(partnerWebhookEndpoints)
    .where(eq(partnerWebhookEndpoints.developerApiKeyId, developerApiKeyId));
  return row ?? null;
}

/**
 * Creates the key's endpoint or changes its address. A null `secretEnc` keeps the stored secret;
 * creating always needs one.
 */
export async function savePartnerWebhookEndpoint(
  database: DatabaseExecutor,
  values: { developerApiKeyId: string; url: string; secretEnc: string | null; now: Date },
): Promise<PartnerWebhookEndpoint> {
  const changes = {
    url: values.url,
    updatedAt: values.now,
    ...(values.secretEnc === null ? {} : { secretEnc: values.secretEnc }),
  };
  const [updated] = await database
    .update(partnerWebhookEndpoints)
    .set(changes)
    .where(eq(partnerWebhookEndpoints.developerApiKeyId, values.developerApiKeyId))
    .returning(endpointColumns);
  if (updated !== undefined) {
    return updated;
  }
  if (values.secretEnc === null) {
    throw new Error("A new partner webhook endpoint needs a secret");
  }
  const [created] = await database
    .insert(partnerWebhookEndpoints)
    .values({
      developerApiKeyId: values.developerApiKeyId,
      url: values.url,
      secretEnc: values.secretEnc,
      createdAt: values.now,
      updatedAt: values.now,
    })
    .returning(endpointColumns);
  if (created === undefined) {
    throw new Error("Partner webhook endpoint was not stored");
  }
  return created;
}

/** Turns delivery off for the key; its pending deliveries go with it. */
export async function deletePartnerWebhookEndpoint(
  database: DatabaseExecutor,
  developerApiKeyId: string,
): Promise<boolean> {
  const deleted = await database
    .delete(partnerWebhookEndpoints)
    .where(eq(partnerWebhookEndpoints.developerApiKeyId, developerApiKeyId))
    .returning({ id: partnerWebhookEndpoints.id });
  return deleted.length > 0;
}

// Only endpoints of active keys receive new or queued events.
const activeKeyOfEndpoint = and(
  eq(developerApiKeys.id, partnerWebhookEndpoints.developerApiKeyId),
  isNull(developerApiKeys.revokedAt),
  gt(developerApiKeys.expiresAt, sql`now()`),
);

const linkingKeys = alias(developerApiKeys, "linking_keys");

/**
 * The endpoint that receives a student's events: the caller key's own endpoint, else the
 * newest endpoint of an active key owned by whoever owns the key that linked her account
 * (a rotated key keeps receiving). Null when none applies: the event is not sent anywhere else.
 */
export async function findPartnerEndpointForSubject(
  database: DatabaseExecutor,
  subject: string,
  developerApiKeyId: string | null,
): Promise<{ id: string } | null> {
  if (developerApiKeyId !== null) {
    const [own] = await database
      .select({ id: partnerWebhookEndpoints.id })
      .from(partnerWebhookEndpoints)
      .innerJoin(developerApiKeys, activeKeyOfEndpoint)
      .where(eq(partnerWebhookEndpoints.developerApiKeyId, developerApiKeyId));
    if (own !== undefined) {
      return own;
    }
  }
  const [linked] = await database
    .select({ id: partnerWebhookEndpoints.id })
    .from(partnerAccounts)
    .innerJoin(linkingKeys, eq(linkingKeys.id, partnerAccounts.developerApiKeyId))
    .innerJoin(developerApiKeys, eq(developerApiKeys.createdByUserId, linkingKeys.createdByUserId))
    .innerJoin(partnerWebhookEndpoints, activeKeyOfEndpoint)
    .where(eq(partnerAccounts.subject, subject))
    .orderBy(desc(partnerWebhookEndpoints.createdAt))
    .limit(1);
  return linked ?? null;
}

export interface PartnerDeliveryValues {
  endpointId: string;
  type: string;
  subject: string;
  organizationId: string | null;
  data: Record<string, unknown>;
}

export async function insertPartnerDelivery(
  database: DatabaseExecutor,
  values: PartnerDeliveryValues,
): Promise<string> {
  const [row] = await database
    .insert(partnerWebhookDeliveries)
    .values(values)
    .returning({ id: partnerWebhookDeliveries.id });
  if (row === undefined) {
    throw new Error("Partner delivery was not stored");
  }
  return row.id;
}

export interface DuePartnerDelivery {
  id: string;
  type: string;
  subject: string;
  data: Record<string, unknown>;
  attempts: number;
  createdAt: Date;
  url: string;
  secretEnc: string;
  /** The name the team gave the partner's developer key, for the problem text. */
  partnerName: string;
}

/**
 * Takes up to `limit` due deliveries and leases them: their next attempt moves ahead by the
 * lease, so a run that dies leaves them to the next one, and `SKIP LOCKED` keeps workers apart.
 */
export async function claimDuePartnerDeliveries(
  database: Database,
  claim: { now: Date; limit: number; leaseMilliseconds: number },
): Promise<DuePartnerDelivery[]> {
  return database.transaction(async (transaction) => {
    const due = await transaction
      .select({
        id: partnerWebhookDeliveries.id,
        type: partnerWebhookDeliveries.type,
        subject: partnerWebhookDeliveries.subject,
        data: partnerWebhookDeliveries.data,
        attempts: partnerWebhookDeliveries.attempts,
        createdAt: partnerWebhookDeliveries.createdAt,
        url: partnerWebhookEndpoints.url,
        secretEnc: partnerWebhookEndpoints.secretEnc,
        partnerName: developerApiKeys.name,
      })
      .from(partnerWebhookDeliveries)
      .innerJoin(
        partnerWebhookEndpoints,
        eq(partnerWebhookEndpoints.id, partnerWebhookDeliveries.endpointId),
      )
      .innerJoin(developerApiKeys, activeKeyOfEndpoint)
      .where(
        and(
          eq(partnerWebhookDeliveries.status, "pending"),
          lte(
            partnerWebhookDeliveries.nextAttemptAt,
            sql`greatest(${claim.now.toISOString()}::timestamptz, now())`,
          ),
        ),
      )
      .orderBy(asc(partnerWebhookDeliveries.nextAttemptAt))
      .limit(claim.limit)
      .for("update", { of: partnerWebhookDeliveries, skipLocked: true });
    if (due.length === 0) {
      return [];
    }
    await transaction
      .update(partnerWebhookDeliveries)
      .set({ nextAttemptAt: new Date(claim.now.getTime() + claim.leaseMilliseconds) })
      .where(
        inArray(
          partnerWebhookDeliveries.id,
          due.map(({ id }) => id),
        ),
      );
    return due;
  });
}

export async function markPartnerDeliveryDelivered(
  database: DatabaseExecutor,
  id: string,
  result: { attempts: number; statusCode: number; now: Date },
): Promise<void> {
  await database
    .update(partnerWebhookDeliveries)
    .set({
      status: "delivered",
      attempts: result.attempts,
      lastStatusCode: result.statusCode,
      lastError: null,
      deliveredAt: result.now,
    })
    .where(eq(partnerWebhookDeliveries.id, id));
}

/** Records a failed attempt; with no next attempt the delivery is marked failed for support. */
export async function markPartnerDeliveryAttemptFailed(
  database: DatabaseExecutor,
  id: string,
  result: {
    attempts: number;
    statusCode: number | null;
    error: string;
    nextAttemptAt: Date | null;
  },
): Promise<void> {
  await database
    .update(partnerWebhookDeliveries)
    .set({
      status: result.nextAttemptAt === null ? "failed" : "pending",
      attempts: result.attempts,
      lastStatusCode: result.statusCode,
      lastError: result.error.slice(0, 500),
      ...(result.nextAttemptAt === null ? {} : { nextAttemptAt: result.nextAttemptAt }),
    })
    .where(eq(partnerWebhookDeliveries.id, id));
}
