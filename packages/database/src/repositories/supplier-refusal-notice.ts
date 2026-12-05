import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Database } from "../client.ts";
import { listings, listingTargets, storeConnections, supplierProducts } from "../schema/index.ts";

/** A refusal only the supplier can correct, with what the reseller's notice tells them. */
export interface SupplierRefusal {
  listingTitle: string;
  /** Each refused store the supplier was not told about yet, with what it refused. */
  refusals: { storeName: string; reason: string }[];
  /** The first of those stores: the conversation with the supplier is about it. */
  storeConnectionId: string;
  supplierId: string;
  /** Every refused store of the listing the supplier was not told about yet. */
  targetIds: string[];
}

/**
 * The listing's refusal of the supplier's data that the supplier was not told about yet.
 *
 * @throws {AppError} NOT_FOUND when the listing is not the tenant's or has no such refusal.
 * @throws {AppError} CONFLICT when the supplier was already told about every one of them.
 */
export async function findSupplierRefusal(
  database: Database,
  tenantId: string,
  listingId: string,
): Promise<SupplierRefusal> {
  const rows = await database
    .select({
      targetId: listingTargets.id,
      notifiedAt: listingTargets.supplierNotifiedAt,
      reason: listingTargets.errorReason,
      storeConnectionId: listingTargets.storeConnectionId,
      storeName: storeConnections.shopName,
      listingTitle: listings.title,
      supplierId: supplierProducts.supplierId,
    })
    .from(listingTargets)
    .innerJoin(listings, eq(listings.id, listingTargets.listingId))
    .innerJoin(supplierProducts, eq(supplierProducts.id, listings.supplierProductId))
    .innerJoin(storeConnections, eq(storeConnections.id, listingTargets.storeConnectionId))
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        eq(listingTargets.listingId, listingId),
        eq(listingTargets.status, "error"),
        eq(listingTargets.errorFixedBy, "supplier"),
      ),
    )
    .orderBy(asc(storeConnections.shopName));
  const pending = rows.filter((row) => row.notifiedAt === null);
  const [first] = pending;
  if (rows.length === 0) {
    throw notFoundError(
      "Este anúncio não está parado por um dado do fornecedor. Atualize a página e confira o motivo.",
    );
  }
  if (first === undefined) {
    throw conflictError(
      "O fornecedor já foi avisado deste anúncio. Quando ele corrigir o cadastro, clique em Tentar de novo.",
    );
  }
  return {
    listingTitle: first.listingTitle,
    refusals: pending.map((row) => ({ storeName: row.storeName, reason: row.reason ?? "" })),
    storeConnectionId: first.storeConnectionId,
    supplierId: first.supplierId,
    targetIds: pending.map((row) => row.targetId),
  };
}

/**
 * Marks the refusals as told to the supplier, only those not marked yet, so a double click sends
 * one notice. Returns how many it marked now.
 */
export async function claimSupplierRefusalNotice(
  database: Database,
  tenantId: string,
  targetIds: readonly string[],
  at: Date,
): Promise<number> {
  if (targetIds.length === 0) {
    return 0;
  }
  const marked = await database
    .update(listingTargets)
    .set({ supplierNotifiedAt: at })
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        inArray(listingTargets.id, [...targetIds]),
        isNull(listingTargets.supplierNotifiedAt),
      ),
    )
    .returning({ id: listingTargets.id });
  return marked.length;
}

/** Undoes a claim whose notice could not be sent, so the reseller can try again. */
export async function releaseSupplierRefusalNotice(
  database: Database,
  tenantId: string,
  targetIds: readonly string[],
  at: Date,
): Promise<void> {
  if (targetIds.length === 0) {
    return;
  }
  await database
    .update(listingTargets)
    .set({ supplierNotifiedAt: null })
    .where(
      and(
        eq(listingTargets.tenantId, tenantId),
        inArray(listingTargets.id, [...targetIds]),
        eq(listingTargets.supplierNotifiedAt, at),
      ),
    );
}
