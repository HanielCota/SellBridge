import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { conflictError } from "@sellbridge/shared/errors";
import type { DatabaseExecutor, Transaction } from "../client.ts";
import { developerStoreSetups } from "../schema/index.ts";
import type { DeveloperStoreSetup } from "./developer-store-setups.ts";

/** The setup this key already created with this Idempotency-Key; refuses a changed body. */
export async function findReplayedStoreSetup(
  database: DatabaseExecutor,
  request: { keyId: string; idempotencyKey: string; fingerprint: string },
): Promise<DeveloperStoreSetup | null> {
  const [previous] = await database
    .select()
    .from(developerStoreSetups)
    .where(
      and(
        eq(developerStoreSetups.keyId, request.keyId),
        eq(developerStoreSetups.idempotencyKey, request.idempotencyKey),
      ),
    );
  if (previous === undefined) {
    return null;
  }
  if (previous.fingerprint !== request.fingerprint) {
    throw conflictError("Esta Idempotency-Key já foi usada em outro pedido.");
  }
  return previous;
}

/** Serializes creation of automatic setups for the organization until commit. */
export async function lockAutomaticStoreSetup(
  transaction: Transaction,
  tenantId: string,
): Promise<void> {
  await transaction.execute(
    sql`select pg_advisory_xact_lock(hashtext('automatic-store-setup'), hashtext(${tenantId}))`,
  );
}

/** Whether the organization has an automatic setup whose final event was not sent yet. */
export async function hasRunningAutomaticSetup(
  database: DatabaseExecutor,
  tenantId: string,
): Promise<boolean> {
  const [running] = await database
    .select({ id: developerStoreSetups.id })
    .from(developerStoreSetups)
    .where(
      and(
        eq(developerStoreSetups.tenantId, tenantId),
        eq(developerStoreSetups.mode, "automatic"),
        isNull(developerStoreSetups.finishedAt),
      ),
    )
    .limit(1);
  return running !== undefined;
}

export type AutomaticStoreSetupValues = Pick<
  typeof developerStoreSetups.$inferInsert,
  | "keyId"
  | "idempotencyKey"
  | "fingerprint"
  | "plan"
  | "expiresAt"
  | "tenantId"
  | "storeId"
  | "approvedBy"
  | "approvedAt"
  | "publications"
  | "profileState"
  | "discountState"
  | "skippedProductIds"
>;

/** Records an automatic setup as already approved; it runs under the publish authorization. */
export async function insertAutomaticStoreSetup(
  database: DatabaseExecutor,
  values: AutomaticStoreSetupValues,
): Promise<DeveloperStoreSetup> {
  const [created] = await database
    .insert(developerStoreSetups)
    .values({ ...values, mode: "automatic" })
    .returning();
  if (created === undefined) {
    throw new Error("Automatic store setup was not stored");
  }
  return created;
}

/** Automatic setups still waiting for their final partner event, oldest first. */
export async function findRunningAutomaticSetups(
  database: DatabaseExecutor,
  limit: number,
): Promise<DeveloperStoreSetup[]> {
  return database
    .select()
    .from(developerStoreSetups)
    .where(
      and(
        eq(developerStoreSetups.mode, "automatic"),
        isNull(developerStoreSetups.finishedAt),
        isNotNull(developerStoreSetups.approvedAt),
      ),
    )
    .orderBy(asc(developerStoreSetups.approvedAt))
    .limit(limit);
}

/** Claims unfinished progress for this transaction. Another worker may already be processing it. */
export async function lockRunningAutomaticSetup(
  transaction: Transaction,
  setupId: string,
): Promise<DeveloperStoreSetup | null> {
  const [setup] = await transaction
    .select()
    .from(developerStoreSetups)
    .where(
      and(
        eq(developerStoreSetups.id, setupId),
        eq(developerStoreSetups.mode, "automatic"),
        isNull(developerStoreSetups.finishedAt),
      ),
    )
    .for("update", { skipLocked: true });
  return setup ?? null;
}

/** Remembers which products already had their partner event, and whether the setup is done. */
export async function recordSetupProgressNotified(
  database: DatabaseExecutor,
  setupId: string,
  progress: { productIds: readonly string[]; finishedAt: Date | null },
): Promise<void> {
  if (progress.productIds.length === 0 && progress.finishedAt === null) {
    return;
  }
  await database
    .update(developerStoreSetups)
    .set({
      notifiedProductIds: sql`array(select distinct unnest(${developerStoreSetups.notifiedProductIds} || ${sql.param([...progress.productIds])}::uuid[]))`,
      ...(progress.finishedAt === null ? {} : { finishedAt: progress.finishedAt }),
    })
    .where(eq(developerStoreSetups.id, setupId));
}
