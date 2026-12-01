import {
  getCustomer,
  lastAdminActionAt,
  listCustomerSignals,
  openTeamTicket,
  queueSupportReplyNotices,
  recordAdminEvent,
} from "@sellbridge/database/repositories";
import { notFoundError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import {
  customerNoticeSchema,
  groupNoticeSchema,
  noticeAudienceSchema,
  type NoticeAudience,
} from "@sellbridge/shared/schemas";
import { createServerFn } from "@tanstack/react-start";
import { database } from "@/lib/server/database";
import { adminMiddleware } from "@/lib/server/middleware";
import type { AdminAction } from "./admin-actions";
import {
  assertCanReceiveNotice,
  assertGroupNoticeAllowed,
  assertGroupSize,
  GROUP_NOTICE_INTERVAL_MILLISECONDS,
  pickNoticeRecipients,
} from "./customer-notice";

/** Names shown in the confirmation, so the team sees who the group is before sending. */
const PREVIEW_NAMES = 5;
/** Tickets opened at once in a group send: enough to be quick, few enough for the pool. */
const SEND_BATCH_SIZE = 10;

interface NoticeMessage {
  adminId: string;
  customerId: string;
  tenantId: string;
  subject: string;
  body: string;
}

/** Puts the notice in the reseller's bell; a failure is logged, the ticket stays opened. */
async function notifyCustomer(ticketId: string): Promise<void> {
  try {
    await queueSupportReplyNotices(database, { ticketId, at: new Date() });
  } catch (error) {
    logger.warn("admin.customer_notice_bell_failed", { ticketId, error });
  }
}

async function sendNotice(message: NoticeMessage, action: AdminAction): Promise<string> {
  const { ticketId } = await openTeamTicket(database, {
    tenantId: message.tenantId,
    customerId: message.customerId,
    authorId: message.adminId,
    subject: message.subject,
    body: message.body,
  });
  await recordAdminEvent(database, {
    adminId: message.adminId,
    userId: message.customerId,
    action,
    details: { ticketId },
  });
  await notifyCustomer(ticketId);
  return ticketId;
}

async function groupRecipients(audience: NoticeAudience) {
  const now = new Date();
  const customers = await listCustomerSignals(database, { supplierId: audience.supplier }, now);
  return pickNoticeRecipients(customers, audience.step, now);
}

export const adminOpenCustomerTicket = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(customerNoticeSchema)
  .handler(async ({ context, data }) => {
    const customer = await getCustomer(database, data.userId);
    if (customer === null) {
      throw notFoundError("Cliente não encontrado. Volte à lista de clientes e busque de novo.");
    }
    const tenantId = assertCanReceiveNotice(customer);
    const ticketId = await sendNotice(
      {
        adminId: context.userId,
        customerId: customer.id,
        tenantId,
        subject: data.subject,
        body: data.body,
      },
      "team_ticket_opened",
    );
    logger.info("admin.customer_ticket_opened", { adminId: context.userId, ticketId });
    return { ticketId };
  });

export const adminPreviewGroupNotice = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .validator(noticeAudienceSchema)
  .handler(async ({ data }) => {
    const recipients = await groupRecipients(data);
    return {
      count: recipients.length,
      names: recipients.slice(0, PREVIEW_NAMES).map((recipient) => recipient.name),
    };
  });

export const adminSendGroupNotice = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(groupNoticeSchema)
  .handler(async ({ context, data }) => {
    const now = new Date();
    const lastSentAt = await lastAdminActionAt(database, {
      adminId: context.userId,
      action: "group_notice_sent",
      since: new Date(now.getTime() - GROUP_NOTICE_INTERVAL_MILLISECONDS),
    });
    assertGroupNoticeAllowed(lastSentAt, now);
    const recipients = await groupRecipients(data);
    assertGroupSize(recipients.length);
    for (let start = 0; start < recipients.length; start += SEND_BATCH_SIZE) {
      const batch = recipients.slice(start, start + SEND_BATCH_SIZE);
      await Promise.all(
        batch.map((recipient) =>
          sendNotice(
            {
              adminId: context.userId,
              customerId: recipient.id,
              tenantId: assertCanReceiveNotice(recipient),
              subject: data.subject,
              body: data.body,
            },
            "group_notice_sent",
          ),
        ),
      );
    }
    logger.info("admin.group_notice_sent", {
      adminId: context.userId,
      step: data.step,
      count: recipients.length,
    });
    return { sent: recipients.length };
  });
