import { refundApprovalContent } from "@sellbridge/shared/notification-events";
import { eq } from "drizzle-orm";
import type { Database } from "../client.ts";
import { orders, orderShipments, shipmentPayments, suppliers } from "../schema/index.ts";
import { notifyWorkspace } from "./notification-producers.ts";

/**
 * Tells the supplier, once per payment, that a refund waits for its approval in its own Asaas
 * account. A supplier without a panel gets nothing: the team already has it on Problemas.
 */
export async function noticeRefundApproval(
  database: Database,
  input: { paymentId: string; amountCents: number },
): Promise<void> {
  const [row] = await database
    .select({
      organizationId: suppliers.organizationId,
      externalOrderId: orders.externalOrderId,
      directToSupplier: shipmentPayments.directToSupplier,
    })
    .from(shipmentPayments)
    .innerJoin(orderShipments, eq(orderShipments.id, shipmentPayments.shipmentId))
    .innerJoin(orders, eq(orders.id, orderShipments.orderId))
    .innerJoin(suppliers, eq(suppliers.id, shipmentPayments.supplierId))
    .where(eq(shipmentPayments.id, input.paymentId));
  if (row === undefined || row.organizationId === null || !row.directToSupplier) {
    return;
  }
  await notifyWorkspace(database, {
    tenantId: row.organizationId,
    event: "shipment_problem",
    dedupeKey: `payment:${input.paymentId}:refund_approval`,
    content: refundApprovalContent({
      externalOrderId: row.externalOrderId,
      amountCents: input.amountCents,
    }),
  });
}
