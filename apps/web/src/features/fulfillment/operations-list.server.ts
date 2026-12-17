import { listOperationalOrders } from "@sellbridge/database/repositories";
import { database } from "@/lib/server/database";
import { resellerPaymentDueParcels } from "@/features/supplier-payments/supplier-payments.server";

type OperationalSearch = Parameters<typeof listOperationalOrders>[2];

/**
 * The reseller's orders list, each parcel marked when its supplier still waits for the reseller's
 * payment: "Comprador pagou" alone would read as everything being paid.
 */
export async function listOperationsWithPayments(tenantId: string, search: OperationalSearch) {
  const listing = await listOperationalOrders(database, tenantId, search);
  const due = await resellerPaymentDueParcels(
    listing.items.flatMap((order) =>
      order.shipments.map((shipment) => ({
        id: shipment.id,
        supplierId: shipment.supplierId,
        catalogKind: shipment.catalogKind,
        shipmentStatus: shipment.status,
        hasPayableAmount: shipment.hasPayableAmount,
        orderStatus: order.status,
      })),
    ),
  );
  return {
    ...listing,
    items: listing.items.map((order) => ({
      ...order,
      shipments: order.shipments.map((shipment) => ({
        ...shipment,
        paymentDue: due.has(shipment.id),
      })),
    })),
  };
}
