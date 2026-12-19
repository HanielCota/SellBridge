import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, or } from "drizzle-orm";
import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import type { Database, DatabaseExecutor } from "../client.ts";
import {
  developerApiKeys,
  developerStoreSetups,
  listingTargets,
  member,
  storeConnections,
  user,
} from "../schema/index.ts";

export type DeveloperStoreSetup = typeof developerStoreSetups.$inferSelect;

export async function createStoreSetup(
  database: Database,
  input: Pick<
    typeof developerStoreSetups.$inferInsert,
    "keyId" | "idempotencyKey" | "fingerprint" | "plan" | "expiresAt"
  >,
  validate: () => Promise<void>,
): Promise<DeveloperStoreSetup> {
  const findPrevious = async () => {
    const [previous] = await database
      .select()
      .from(developerStoreSetups)
      .where(
        and(
          eq(developerStoreSetups.keyId, input.keyId),
          eq(developerStoreSetups.idempotencyKey, input.idempotencyKey),
        ),
      );
    if (previous && previous.fingerprint !== input.fingerprint) {
      throw conflictError("Esta Idempotency-Key já foi usada em outro pedido.");
    }
    return previous;
  };
  const replay = await findPrevious();
  if (replay) {
    return replay;
  }
  await validate();
  const [created] = await database
    .insert(developerStoreSetups)
    .values(input)
    .onConflictDoNothing({
      target: [developerStoreSetups.keyId, developerStoreSetups.idempotencyKey],
    })
    .returning();
  if (created) {
    return created;
  }
  const previous = await findPrevious();
  if (!previous) {
    throw conflictError("O pedido anterior está indisponível. Gere uma nova Idempotency-Key.");
  }
  return previous;
}

export async function getStoreSetup(database: DatabaseExecutor, keyId: string, id: string) {
  const [setup] = await database
    .select()
    .from(developerStoreSetups)
    .where(and(eq(developerStoreSetups.id, id), eq(developerStoreSetups.keyId, keyId)));
  if (!setup) {
    throw notFoundError("Pedido da Loja Pronta não encontrado.");
  }
  return setup;
}

export async function findStoreSetupApproval(
  database: DatabaseExecutor,
  token: string,
  lock = false,
) {
  const query = database
    .select({
      setup: developerStoreSetups,
      key: {
        scopes: developerApiKeys.scopes,
        email: user.email,
        emailVerified: user.emailVerified,
        banned: user.banned,
        expiresAt: developerApiKeys.expiresAt,
        revokedAt: developerApiKeys.revokedAt,
      },
    })
    .from(developerStoreSetups)
    .innerJoin(developerApiKeys, eq(developerApiKeys.id, developerStoreSetups.keyId))
    .innerJoin(user, eq(user.id, developerApiKeys.createdByUserId))
    .where(eq(developerStoreSetups.approvalToken, token));
  const [row] = await (lock ? query.for("no key update") : query);
  return row ?? null;
}

export async function approveStoreSetup(
  transaction: DatabaseExecutor,
  id: string,
  approval: Pick<
    DeveloperStoreSetup,
    | "tenantId"
    | "storeId"
    | "approvedBy"
    | "approvedAt"
    | "publications"
    | "profileState"
    | "discountState"
    | "plan"
  >,
) {
  await transaction
    .update(developerStoreSetups)
    .set(approval)
    .where(eq(developerStoreSetups.id, id));
}

export async function getStoreSetupTargets(database: DatabaseExecutor, setup: DeveloperStoreSetup) {
  const ids = setup.publications?.flatMap(({ targetIds }) => targetIds) ?? [];
  if (ids.length === 0 || setup.tenantId === null) {
    return [];
  }
  return database
    .select({
      id: listingTargets.id,
      status: listingTargets.status,
      externalId: listingTargets.externalId,
      publishedAt: listingTargets.publishedAt,
    })
    .from(listingTargets)
    .where(and(eq(listingTargets.tenantId, setup.tenantId), inArray(listingTargets.id, ids)));
}

export async function findDueStoreSetupProfiles(database: Database, now: Date) {
  return database
    .select({ id: developerStoreSetups.id, storeId: developerStoreSetups.storeId })
    .from(developerStoreSetups)
    .where(
      and(
        eq(developerStoreSetups.profileState, "queued"),
        or(
          isNull(developerStoreSetups.profileRetryAt),
          lte(developerStoreSetups.profileRetryAt, now),
        ),
      ),
    )
    .orderBy(asc(developerStoreSetups.approvedAt))
    .limit(10);
}

export async function claimStoreSetupProfile(
  database: Database,
  candidate: { id: string; storeId: string | null },
  now: Date,
  leaseUntil: Date,
) {
  const { id, storeId } = candidate;
  return database.transaction(async (transaction) => {
    if (storeId !== null) {
      await lockProfileStore(transaction, storeId);
      const [busy] = await transaction
        .select({ id: developerStoreSetups.id })
        .from(developerStoreSetups)
        .where(
          and(
            eq(developerStoreSetups.storeId, storeId),
            ne(developerStoreSetups.id, id),
            eq(developerStoreSetups.profileState, "queued"),
            gt(developerStoreSetups.profileRetryAt, now),
          ),
        )
        .limit(1);
      if (busy) {
        return null;
      }
    }
    const [row] = await transaction
      .update(developerStoreSetups)
      .set({ profileRetryAt: leaseUntil })
      .where(
        and(
          eq(developerStoreSetups.id, id),
          eq(developerStoreSetups.profileState, "queued"),
          or(
            isNull(developerStoreSetups.profileRetryAt),
            lte(developerStoreSetups.profileRetryAt, now),
          ),
        ),
      )
      .returning();
    return row ?? null;
  });
}

async function lockProfileStore(transaction: DatabaseExecutor, storeId: string) {
  await transaction
    .select({ id: storeConnections.id })
    .from(storeConnections)
    .where(eq(storeConnections.id, storeId))
    .for("no key update");
}

export async function findAuthorizedSetupStore(
  database: DatabaseExecutor,
  setup: DeveloperStoreSetup,
  lock = false,
) {
  const { storeId, tenantId, approvedBy } = setup;
  if (!storeId || !tenantId || !approvedBy) {
    return null;
  }
  const query = database
    .select({ store: storeConnections })
    .from(storeConnections)
    .innerJoin(
      member,
      and(eq(member.organizationId, storeConnections.tenantId), eq(member.userId, approvedBy)),
    )
    .innerJoin(user, eq(user.id, member.userId))
    .where(
      and(
        eq(storeConnections.id, storeId),
        eq(storeConnections.tenantId, tenantId),
        eq(storeConnections.marketplace, "shopee"),
        eq(storeConnections.status, "connected"),
        eq(storeConnections.manual, false),
        eq(member.role, "owner"),
        or(eq(user.banned, false), isNull(user.banned)),
      ),
    );
  const [store] = await (lock ? query.for("no key update", { of: storeConnections }) : query);
  return store?.store ?? null;
}

export async function finishStoreSetupProfile(
  database: Database,
  setup: DeveloperStoreSetup,
  result: Pick<DeveloperStoreSetup, "profileState" | "profileError" | "profileRetryAt">,
  shopName?: string,
) {
  const claimedUntil = setup.profileRetryAt;
  if (claimedUntil === null) {
    return;
  }
  await database.transaction(async (transaction) => {
    if (setup.storeId !== null) {
      await lockProfileStore(transaction, setup.storeId);
    }
    const [finished] = await transaction
      .update(developerStoreSetups)
      .set({
        ...result,
        profileAttempts: setup.profileAttempts + 1,
      })
      .where(
        and(
          eq(developerStoreSetups.id, setup.id),
          eq(developerStoreSetups.profileState, "queued"),
          eq(developerStoreSetups.profileRetryAt, claimedUntil),
        ),
      )
      .returning({ id: developerStoreSetups.id });
    if (finished && shopName && setup.storeId && setup.tenantId) {
      await transaction
        .update(storeConnections)
        .set({ shopName })
        .where(
          and(
            eq(storeConnections.id, setup.storeId),
            eq(storeConnections.tenantId, setup.tenantId),
          ),
        );
    }
  });
}

export async function isLatestStoreSetupProfile(
  database: DatabaseExecutor,
  setup: DeveloperStoreSetup,
) {
  if (!setup.storeId || !setup.tenantId) {
    return false;
  }
  const [latest] = await database
    .select({ id: developerStoreSetups.id })
    .from(developerStoreSetups)
    .where(
      and(
        eq(developerStoreSetups.storeId, setup.storeId),
        eq(developerStoreSetups.tenantId, setup.tenantId),
        isNotNull(developerStoreSetups.profileState),
      ),
    )
    .orderBy(desc(developerStoreSetups.approvedAt), desc(developerStoreSetups.id))
    .limit(1);
  return latest?.id === setup.id;
}

export async function resetStoreSetupProfile(
  database: DatabaseExecutor,
  setup: DeveloperStoreSetup,
) {
  if (!(await isLatestStoreSetupProfile(database, setup))) {
    throw conflictError("Há um pedido mais recente para o perfil desta loja.");
  }
  await database
    .update(developerStoreSetups)
    .set({
      profileState: "queued",
      profileError: null,
      profileAttempts: 0,
      profileRetryAt: null,
    })
    .where(
      and(eq(developerStoreSetups.id, setup.id), eq(developerStoreSetups.profileState, "failed")),
    );
}
