import { and, eq, isNull } from "drizzle-orm";
import type { DatabaseExecutor } from "../client.ts";
import {
  type PartnerConnectionFailure,
  partnerShopeeConnections,
  storeConnections,
} from "../schema/index.ts";
import { storeSupplierIds } from "./sql/store-supplier-match.ts";

export type PartnerShopeeConnection = typeof partnerShopeeConnections.$inferSelect;

export async function createPartnerShopeeConnection(
  database: DatabaseExecutor,
  values: Pick<
    typeof partnerShopeeConnections.$inferInsert,
    | "developerApiKeyId"
    | "subject"
    | "organizationId"
    | "userId"
    | "stateHash"
    | "codeVerifier"
    | "returnUrl"
    | "expiresAt"
  >,
): Promise<PartnerShopeeConnection> {
  const [row] = await database.insert(partnerShopeeConnections).values(values).returning();
  if (row === undefined) {
    throw new Error("Partner Shopee connection was not stored");
  }
  return row;
}

export async function findPartnerShopeeConnectionByState(
  database: DatabaseExecutor,
  stateHash: string,
): Promise<PartnerShopeeConnection | null> {
  const [row] = await database
    .select()
    .from(partnerShopeeConnections)
    .where(eq(partnerShopeeConnections.stateHash, stateHash));
  return row ?? null;
}

/**
 * Takes a pending connection for its callback, once: a second callback with the same state
 * finds nothing. The caller still checks `expiresAt`.
 */
export async function claimPartnerShopeeConnection(
  database: DatabaseExecutor,
  stateHash: string,
  now: Date,
): Promise<PartnerShopeeConnection | null> {
  const [row] = await database
    .update(partnerShopeeConnections)
    .set({ completedAt: now })
    .where(
      and(
        eq(partnerShopeeConnections.stateHash, stateHash),
        eq(partnerShopeeConnections.status, "pending"),
        isNull(partnerShopeeConnections.completedAt),
      ),
    )
    .returning();
  return row ?? null;
}

export async function finishPartnerShopeeConnection(
  database: DatabaseExecutor,
  id: string,
  result:
    | { status: "connected"; storeId: string; now: Date }
    | { status: "failed"; failureReason: PartnerConnectionFailure; now: Date },
): Promise<void> {
  await database
    .update(partnerShopeeConnections)
    .set(
      result.status === "connected"
        ? { status: "connected", storeId: result.storeId, completedAt: result.now }
        : { status: "failed", failureReason: result.failureReason, completedAt: result.now },
    )
    .where(eq(partnerShopeeConnections.id, id));
}

/** The connected Shopee shops of an organization, oldest first. */
export async function listConnectedShopeeShops(database: DatabaseExecutor, organizationId: string) {
  return database
    .select({
      storeId: storeConnections.id,
      shopId: storeConnections.externalShopId,
      shopName: storeConnections.shopName,
      supplierIds: storeSupplierIds(storeConnections.id),
    })
    .from(storeConnections)
    .where(
      and(
        eq(storeConnections.tenantId, organizationId),
        eq(storeConnections.marketplace, "shopee"),
        eq(storeConnections.status, "connected"),
      ),
    )
    .orderBy(storeConnections.connectedAt, storeConnections.id);
}
