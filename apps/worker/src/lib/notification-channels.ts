import type { DueNotificationDelivery } from "@sellbridge/database/repositories";
import { renderActionEmail } from "@sellbridge/shared/email-layout";
import type { EmailAttachment, SendEmail } from "@sellbridge/shared/mailer";
import type { QueuedNotificationChannel } from "@sellbridge/shared/notification-content";
import { eventMayEmail } from "@sellbridge/shared/notification-events";

/** `skipped`: the channel cannot deliver at all; retrying would not help. */
export type ChannelOutcome = { status: "sent" } | { status: "skipped"; reason: string };

/**
 * One way of reaching a person. Throwing means a transient failure (retried with backoff);
 * `skipped` means the channel cannot deliver this at all.
 */
export interface NotificationChannel {
  readonly name: QueuedNotificationChannel;
  deliver(delivery: DueNotificationDelivery): Promise<ChannelOutcome>;
}

/** The files an e-mail carries (a parcel's NF-e); throwing retries the delivery later. */
export type EmailAttachmentsFor = (delivery: DueNotificationDelivery) => Promise<EmailAttachment[]>;

async function noAttachments(): Promise<EmailAttachment[]> {
  return [];
}

const BELL_ONLY_REASON = "Aviso só nas notificações do site: este tipo não vai mais por e-mail";

/** E-mail in the branded layout; the stored path becomes a link under APP_URL. */
export function createEmailChannel(
  sendEmail: SendEmail,
  appUrl: string,
  attachmentsFor: EmailAttachmentsFor = noAttachments,
): NotificationChannel {
  return {
    name: "email",
    async deliver(delivery) {
      if (!eventMayEmail(delivery.event)) {
        return { status: "skipped", reason: BELL_ONLY_REASON };
      }
      const { actionPath, invoiceShipmentId: _invoice, ...content } = delivery.content;
      const attachments = await attachmentsFor(delivery);
      const email = renderActionEmail(
        { ...content, actionUrl: new URL(actionPath, appUrl).toString() },
        appUrl,
      );
      await sendEmail({ to: delivery.recipientEmail, ...email, attachments });
      return { status: "sent" };
    },
  };
}

/** No push provider is chosen yet: deliveries are recorded and closed as skipped. */
export function createPushChannel(): NotificationChannel {
  return {
    name: "push",
    async deliver() {
      return { status: "skipped", reason: "Push ainda não configurado" };
    },
  };
}
