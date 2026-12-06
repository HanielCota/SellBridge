import {
  claimSupplierRefusalNotice,
  createTicket,
  findSupplierRefusal,
  listConversationStores,
  queueSupplierConversationNotice,
  releaseSupplierRefusalNotice,
  type SupplierRefusal,
} from "@sellbridge/database/repositories";
import { conflictError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { database } from "@/lib/server/database";
import { supplierRefusalNoticeText } from "./supplier-refusal-notice";

/**
 * Tells the supplier, in a conversation with the store, what its catalog is missing for the
 * listing to publish; a supplier the team still runs (no panel to read it) is told through the
 * team, in a support ticket. One notice per refusal: a double click or a second tab sends nothing
 * more. Returns when it was sent.
 */
export async function notifySupplierOfRefusal(input: {
  tenantId: string;
  userId: string;
  listingId: string;
  now?: Date;
}): Promise<{ notifiedAt: Date }> {
  const refusal = await findSupplierRefusal(database, input.tenantId, input.listingId);
  const supplierAnswers = await supplierReadsConversations(input.tenantId, refusal);
  const notifiedAt = input.now ?? new Date();
  const claimed = await claimSupplierRefusalNotice(
    database,
    input.tenantId,
    refusal.targetIds,
    notifiedAt,
  );
  if (claimed === 0) {
    throw conflictError("O fornecedor já foi avisado deste anúncio.");
  }
  const ticketId = await openNotice(input, refusal, { notifiedAt, supplierAnswers });
  logger.info("listing.supplier_notified", {
    tenantId: input.tenantId,
    listingId: input.listingId,
    ticketId,
    throughTeam: !supplierAnswers,
  });
  if (supplierAnswers) {
    await queueNotice(ticketId, notifiedAt);
  }
  return { notifiedAt };
}

/** Whether the store's supplier has its own panel, where someone reads the conversation. */
async function supplierReadsConversations(
  tenantId: string,
  refusal: SupplierRefusal,
): Promise<boolean> {
  const stores = await listConversationStores(database, tenantId);
  return stores.some(
    (store) =>
      store.storeConnectionId === refusal.storeConnectionId &&
      store.supplierId === refusal.supplierId &&
      store.supplierAnswers,
  );
}

async function openNotice(
  input: { tenantId: string; userId: string },
  refusal: SupplierRefusal,
  delivery: { notifiedAt: Date; supplierAnswers: boolean },
): Promise<string> {
  const { notifiedAt, supplierAnswers } = delivery;
  const text = supplierRefusalNoticeText(refusal);
  const conversation = supplierAnswers
    ? {
        supplierId: refusal.supplierId,
        storeConnectionId: refusal.storeConnectionId,
        topic: "product" as const,
      }
    : undefined;
  try {
    const { ticketId } = await createTicket(database, {
      tenantId: input.tenantId,
      userId: input.userId,
      category: "listing",
      subject: text.subject,
      body: text.body,
      attachments: [],
      conversation,
      now: notifiedAt,
    });
    return ticketId;
  } catch (error) {
    // Not sent: the button comes back, so the reseller can send it again.
    await releaseSupplierRefusalNotice(database, input.tenantId, refusal.targetIds, notifiedAt);
    throw error;
  }
}

async function queueNotice(ticketId: string, at: Date): Promise<void> {
  try {
    await queueSupplierConversationNotice(database, { ticketId, recipient: "supplier", at });
  } catch (error) {
    // The conversation is in the supplier's inbox; only the e-mail about it is missing.
    logger.warn("listing.supplier_notice_email_failed", { ticketId, error });
  }
}
