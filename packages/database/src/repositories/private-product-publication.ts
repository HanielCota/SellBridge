import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { and, count, eq, inArray } from "drizzle-orm";
import type { DatabaseExecutor } from "../client.ts";
import { storeConnections, supplierProducts, suppliers } from "../schema/index.ts";
import { shareLockProductSource } from "./lock-product-source.ts";

/** Checks private ownership and readiness under the same transaction as the publication. */
export async function assertPrivateProductPublication(
  executor: DatabaseExecutor,
  tenantId: string,
  productId: string,
  storeIds: readonly string[],
) {
  await shareLockProductSource(executor, productId);
  const [source] = await executor
    .select({
      kind: suppliers.catalogKind,
      owner: suppliers.ownerTenantId,
      active: suppliers.active,
      productActive: supplierProducts.active,
      reviewStatus: supplierProducts.reviewStatus,
    })
    .from(supplierProducts)
    .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
    .where(eq(supplierProducts.id, productId))
    .for("share", { of: [supplierProducts] });
  if (source?.kind !== "seller") return;
  if (source.owner !== tenantId)
    throw notFoundError("Produto não encontrado. Volte ao Catálogo e escolha outro.");
  if (!source.active || !source.productActive || source.reviewStatus !== "approved") {
    throw conflictError("Deixe este produto pronto antes de publicá-lo.");
  }
  const [stores] = await executor
    .select({ total: count() })
    .from(storeConnections)
    .where(
      and(
        eq(storeConnections.tenantId, tenantId),
        eq(storeConnections.status, "connected"),
        eq(storeConnections.manual, false),
        inArray(storeConnections.id, [...storeIds]),
      ),
    );
  if (stores?.total !== new Set(storeIds).size) {
    throw notFoundError("Uma ou mais lojas escolhidas não estão mais disponíveis.");
  }
}
