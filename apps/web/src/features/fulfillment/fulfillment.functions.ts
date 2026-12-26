import {
  findPanelOrderOfLink,
  getSupplierShipment,
  reforwardShipment,
  restartSellerShipment,
  revokeSupplierLink,
  rotateSupplierLink,
} from "@sellbridge/database/repositories";
import {
  forwardRequestSchema,
  operationsSearchSchema,
  shipmentUpdateSchema,
  supplierTokenSchema,
} from "@sellbridge/shared/schemas";
import { resolvePeriod } from "@sellbridge/shared/period-range";
import { labelBase64Schema } from "@sellbridge/shared/reseller-label-file";
import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { blockedContactLogging } from "@/lib/server/blocked-contact-logging";
import { database } from "@/lib/server/database";
import { publicMiddleware, tenantMiddleware } from "@/lib/server/middleware";
import { loadFulfillmentDetail } from "./fulfillment-detail.server";
import { changeResellerLabel } from "./reseller-label.server";
import { listOperationsWithPayments } from "./operations-list.server";
import { forwardAndNotify } from "./forward.server";
import { writeShipmentUpdate } from "./shipments.server";

const idSchema = z.object({ orderId: z.uuid() });
export const listOperationsFn = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(operationsSearchSchema)
  .handler(({ context, data }) => {
    const { period, from, to, ...search } = data;
    // "Tudo" has no date limit; the presets and custom ranges are Brazil calendar days.
    const range = period === "all" ? null : resolvePeriod({ period, from, to }, new Date());
    return listOperationsWithPayments(context.tenantId, {
      ...search,
      orderedFrom: range?.from,
      orderedTo: range?.to,
    });
  });
export const getFulfillmentFn = createServerFn({ method: "GET" })
  .middleware([tenantMiddleware])
  .validator(idSchema)
  .handler(({ context, data }) => loadFulfillmentDetail(context.tenantId, data.orderId));
export const forwardOrderFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware, blockedContactLogging("seller_app")])
  .validator(forwardRequestSchema.and(z.object({ labelBase64: labelBase64Schema.optional() })))
  .handler(({ context, data }) => forwardAndNotify(context.tenantId, data));
/** Adds or changes the label file of a typed sale's parcel that has not left. */
export const changeResellerLabelFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ orderId: z.uuid(), shipmentId: z.uuid(), labelBase64: labelBase64Schema }))
  .handler(({ context, data }) => changeResellerLabel(context.tenantId, data));
export const updateShipmentFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware, blockedContactLogging("seller_app")])
  .validator(shipmentUpdateSchema)
  .handler(({ context, data }) => writeShipmentUpdate(data, { tenantId: context.tenantId }));
export const rotateSupplierLinkFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ shipmentId: z.uuid() }))
  .handler(({ context, data }) => rotateSupplierLink(database, context.tenantId, data.shipmentId));
/** A cancelled parcel back to its supplier, with a new link. */
export const reforwardShipmentFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ shipmentId: z.uuid() }))
  .handler(({ context, data }) => reforwardShipment(database, context.tenantId, data.shipmentId));
/** Restarts only the current tenant's own stopped preparation. */
export const restartOwnShipmentFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ shipmentId: z.uuid() }))
  .handler(({ context, data }) =>
    restartSellerShipment(database, context.tenantId, data.shipmentId),
  );
export const revokeSupplierLinkFn = createServerFn({ method: "POST" })
  .middleware([tenantMiddleware])
  .validator(z.object({ shipmentId: z.uuid() }))
  .handler(({ context, data }) => revokeSupplierLink(database, context.tenantId, data.shipmentId));
function privateResponse() {
  setResponseHeader("Cache-Control", "no-store");
  setResponseHeader("Referrer-Policy", "no-referrer");
  setResponseHeader("X-Robots-Tag", "noindex, nofollow");
}
// POST: a GET would put the link's token in the request URL (history, proxies, access logs).
export const getSupplierShipmentFn = createServerFn({ method: "POST" })
  .middleware([publicMiddleware])
  .validator(z.object({ token: supplierTokenSchema }))
  .handler(async ({ data }) => {
    privateResponse();
    // A supplier with its own panel works from there: the link only says where to go.
    const panelOrder = await findPanelOrderOfLink(database, data.token);
    if (panelOrder !== null) {
      return { access: "panel" as const, externalOrderId: panelOrder.externalOrderId };
    }
    return { access: "link" as const, shipment: await getSupplierShipment(database, data.token) };
  });
export const updateSupplierShipmentFn = createServerFn({ method: "POST" })
  .middleware([publicMiddleware, blockedContactLogging("supplier_link")])
  .validator(z.object({ token: supplierTokenSchema, update: shipmentUpdateSchema }))
  .handler(({ data }) => {
    privateResponse();
    return writeShipmentUpdate(data.update, { token: data.token });
  });
