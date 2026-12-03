import { notFoundError } from "@sellbridge/shared/errors";
import { and, eq, ne, type SQL } from "drizzle-orm";
import type { Database } from "../client.ts";
import { organization, storeConnections, storeSuppliers } from "../schema/index.ts";

/*
 * The supplier's side of starting a conversation: the stores that sell its products. A supplier
 * reaches a reseller only through such a store, never any other account.
 */

/** A live store selling the supplier's products, with the reseller account that owns it. */
export interface ResellerConversationStore {
  storeConnectionId: string;
  storeName: string;
  /** The reseller's account name: what the supplier reads, never their phone or e-mail. */
  resellerName: string;
}

interface StoreOfSupplier extends ResellerConversationStore {
  tenantId: string;
}

function storesOfSupplier(database: Database, supplierId: string, condition?: SQL) {
  return database
    .select({
      storeConnectionId: storeConnections.id,
      storeName: storeConnections.shopName,
      resellerName: organization.name,
      tenantId: storeConnections.tenantId,
    })
    .from(storeSuppliers)
    .innerJoin(storeConnections, eq(storeConnections.id, storeSuppliers.storeConnectionId))
    .innerJoin(organization, eq(organization.id, storeConnections.tenantId))
    .where(
      and(
        eq(storeSuppliers.supplierId, supplierId),
        ne(storeConnections.status, "disconnected"),
        condition,
      ),
    );
}

/** The live stores that sell the supplier's products, by store name. */
export async function listSupplierConversationStores(
  database: Database,
  supplierId: string,
): Promise<ResellerConversationStore[]> {
  const rows = await storesOfSupplier(database, supplierId).orderBy(
    storeConnections.shopName,
    storeConnections.id,
  );
  return rows.map(({ tenantId: _tenantId, ...store }) => store);
}

/**
 * The store a supplier writes to, with the reseller that owns it. Refused when the store does
 * not sell the supplier's products, is disconnected or does not exist: the same answer for all,
 * so a supplier learns nothing about other accounts.
 */
export async function requireSupplierConversationStore(
  database: Database,
  input: { supplierId: string; storeConnectionId: string },
): Promise<StoreOfSupplier> {
  const [store] = await storesOfSupplier(
    database,
    input.supplierId,
    eq(storeConnections.id, input.storeConnectionId),
  ).limit(1);
  if (store === undefined) {
    throw notFoundError(
      "Esta loja não vende mais os seus produtos. Escolha outra loja da lista para conversar.",
    );
  }
  return store;
}
