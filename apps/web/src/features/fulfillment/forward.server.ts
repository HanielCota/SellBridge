import {
  acceptReleasedShipments,
  forwardOrder,
  forwardRecipients,
  noteSupplierEmailFailed,
  queueReceivingAccountNotices,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import type { forwardOrderSchema } from "@sellbridge/shared/schemas";
import { emailSupplierLinks } from "@sellbridge/shared/supplier-order-email";
import type { z } from "zod";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { sendEmail } from "@/lib/server/mailer";
import { resellerLabelUpload } from "./reseller-label.server";

/** A parcel just forwarded: its supplier link, and whether it already went out by e-mail. */
export interface ForwardedLink {
  shipmentId: string;
  supplierId: string;
  token: string;
  emailed: boolean;
}

/** A failed notice never undoes the forward: it is logged for Problemas. */
async function noticeReceivingAccountWaits(shipmentIds: readonly string[]): Promise<void> {
  try {
    await queueReceivingAccountNotices(database, shipmentIds);
  } catch (error) {
    logger.error("fulfillment.receiving_account_notice_failed", { shipmentIds, error });
  }
}

/** A failed auto-accept never undoes the forward: the worker's sweep accepts it a minute later. */
async function acceptForSuppliers(orderId: string): Promise<void> {
  try {
    await acceptReleasedShipments(database, { orderId });
  } catch (error) {
    logger.error("fulfillment.auto_accept_failed", { orderId, error });
  }
}

/**
 * The reseller's forward, plus an e-mail with the link to every supplier that has an order
 * e-mail (item 21.b). A sale typed by hand brings its label file, kept for the supplier. The e-mail never undoes the forward: a failed one is noted in the parcel's
 * history and the reseller shares the link by hand, as before. Logs carry ids only.
 */
export async function forwardAndNotify(
  tenantId: string,
  {
    labelBase64,
    ...input
  }: z.infer<typeof forwardOrderSchema> & { labelBase64?: string | undefined },
): Promise<ForwardedLink[]> {
  const label = labelBase64 === undefined ? null : resellerLabelUpload(tenantId, labelBase64);
  const links = await forwardOrder(database, tenantId, { ...input, label });
  await acceptForSuppliers(input.orderId);
  await noticeReceivingAccountWaits(links.map((link) => link.shipmentId));
  const recipients = await forwardRecipients(
    database,
    tenantId,
    links.map((link) => link.shipmentId),
  );
  const emailed = await emailSupplierLinks({
    recipients,
    links,
    appUrl: environment.APP_URL,
    send: sendEmail,
    onFailure: async (shipmentId, error) => {
      await noteSupplierEmailFailed(database, tenantId, shipmentId);
      logger.warn("fulfillment.supplier_email_failed", {
        orderId: input.orderId,
        shipmentId,
        error,
      });
    },
  });
  return links.map((link) => ({ ...link, emailed: emailed.has(link.shipmentId) }));
}
