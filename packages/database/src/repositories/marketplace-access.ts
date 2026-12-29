import { and, eq } from "drizzle-orm";
import type { DatabaseExecutor } from "../client.ts";
import { orders, orderShipments, storeConnections, suppliers } from "../schema/index.ts";

export async function findOrderStore(
  database: DatabaseExecutor,
  tenantId: string,
  orderId: string,
) {
  const [row] = await database
    .select({
      externalOrderId: orders.externalOrderId,
      orderStatus: orders.status,
      cancelRequestedAt: orders.cancelRequestedAt,
      store: {
        id: storeConnections.id,
        marketplace: storeConnections.marketplace,
        manual: storeConnections.manual,
        status: storeConnections.status,
        expiresAt: storeConnections.expiresAt,
        accessTokenEnc: storeConnections.accessTokenEnc,
        externalShopId: storeConnections.externalShopId,
        shopName: storeConnections.shopName,
      },
    })
    .from(orders)
    .innerJoin(storeConnections, eq(storeConnections.id, orders.storeConnectionId))
    .where(
      and(
        eq(orders.id, orderId),
        eq(orders.tenantId, tenantId),
        eq(storeConnections.tenantId, tenantId),
      ),
    );
  return row;
}

export function orderSupplierProfiles(
  database: DatabaseExecutor,
  tenantId: string,
  orderId: string,
) {
  return database
    .selectDistinct({ fiscalProfile: suppliers.fiscalProfile })
    .from(orderShipments)
    .innerJoin(suppliers, eq(suppliers.id, orderShipments.supplierId))
    .where(and(eq(orderShipments.orderId, orderId), eq(orderShipments.tenantId, tenantId)));
}

export async function findParcelOrder(
  database: DatabaseExecutor,
  tenantId: string,
  shipmentId: string,
) {
  const [parcel] = await database
    .select({ orderId: orderShipments.orderId })
    .from(orderShipments)
    .where(and(eq(orderShipments.id, shipmentId), eq(orderShipments.tenantId, tenantId)));
  return parcel;
}

/** Only after the supplier token or panel grant has authorized this exact parcel and order. */
export async function authorizedParcelTenant(
  database: DatabaseExecutor,
  shipmentId: string,
  orderId: string,
) {
  const [row] = await database
    .select({ tenantId: orderShipments.tenantId })
    .from(orderShipments)
    .where(and(eq(orderShipments.id, shipmentId), eq(orderShipments.orderId, orderId)));
  if (!row) throw new Error("Acesso inválido");
  return row.tenantId;
}

export async function findQuestionStore(
  database: DatabaseExecutor,
  tenantId: string,
  storeId: string,
) {
  const [store] = await database
    .select({
      status: storeConnections.status,
      accessTokenEnc: storeConnections.accessTokenEnc,
      externalShopId: storeConnections.externalShopId,
    })
    .from(storeConnections)
    .where(and(eq(storeConnections.id, storeId), eq(storeConnections.tenantId, tenantId)));
  return store;
}
