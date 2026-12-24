import type { Database } from "@sellbridge/database";
import {
  claimDueNotificationDeliveries,
  queueLateShipmentNotices,
  queueSupplierPaymentReminders,
  markNotificationAttemptFailed,
  markNotificationSent,
  markNotificationSkipped,
  postponeNotification,
  type DueNotificationDelivery,
} from "@sellbridge/database/repositories";
import { isAppError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { QUEUE_NAMES } from "@sellbridge/shared/queues";
import { emailDailyCapResetsAt, type SendEmail } from "@sellbridge/shared/mailer";
import { nextNotificationAttemptAt } from "@sellbridge/shared/notification-content";
import {
  createEmailChannel,
  createPushChannel,
  type ChannelOutcome,
  type EmailAttachmentsFor,
  type NotificationChannel,
} from "../lib/notification-channels.ts";

export interface NotificationDeliveryDependencies {
  database: Database;
  sendEmail: SendEmail;
  appUrl: string;
  /** The files some e-mails carry (a parcel's NF-e); none when absent. */
  emailAttachments?: EmailAttachmentsFor;
  now?: () => Date;
  /** Tests only: claim one tenant's deliveries so parallel test files don't take each other's. */
  tenantId?: string;
}

export interface NotificationDeliverySummary {
  sent: number;
  failed: number;
  skipped: number;
  /** Held until tomorrow because today's e-mail allowance is used up. */
  postponed: number;
}

/** Deliveries per run (every 10 s), sent concurrently. */
const BATCH_SIZE = 25;
/** Longer than an attempt can take: the NF-e files get 60 s (invoice-attachments), the mailer 10 s. */
const LEASE_MILLISECONDS = 2 * 60 * 1000;
/** Delays move by the hour; looking for new ones every 15 minutes is plenty. */
const LATE_SWEEP_INTERVAL_MILLISECONDS = 15 * 60 * 1000;

type AttemptResult =
  | ChannelOutcome
  | { status: "failed"; error: string }
  | { status: "postponed"; until: Date; reason: string };

/** Provider messages may echo addresses; only our own messages are stored as written. */
function attemptErrorMessage(error: unknown): string {
  if (isAppError(error)) {
    return error.userMessage;
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return "Tempo esgotado";
  }
  return "Falha no envio";
}

async function tryDeliver(
  channel: NotificationChannel,
  delivery: DueNotificationDelivery,
): Promise<AttemptResult> {
  try {
    return await channel.deliver(delivery);
  } catch (error) {
    const capResetsAt = emailDailyCapResetsAt(error);
    if (capResetsAt !== null) {
      // The mailer already logged it and told the team; the notice stays on the bell meanwhile.
      return { status: "postponed", until: capResetsAt, reason: attemptErrorMessage(error) };
    }
    logger.warn("notification.channel_failed", {
      deliveryId: delivery.id,
      channel: delivery.channel,
      error,
    });
    return { status: "failed", error: attemptErrorMessage(error) };
  }
}

async function recordResult(
  database: Database,
  delivery: DueNotificationDelivery,
  result: AttemptResult,
  now: Date,
): Promise<void> {
  if (result.status === "sent") {
    await markNotificationSent(database, delivery.id, now);
    return;
  }
  if (result.status === "skipped") {
    await markNotificationSkipped(database, delivery.id, result.reason);
    return;
  }
  if (result.status === "postponed") {
    await postponeNotification(database, delivery.id, result);
    return;
  }
  const nextAttemptAt = nextNotificationAttemptAt(delivery.attempts + 1, now);
  await markNotificationAttemptFailed(database, delivery.id, {
    error: result.error,
    nextAttemptAt,
  });
  if (nextAttemptAt !== null) {
    logger.warn("notification.delivery_failed", {
      deliveryId: delivery.id,
      event: delivery.event,
      attempt: delivery.attempts + 1,
    });
    return;
  }
  // Every attempt failed: the person never got it, so the team hears of it on Problemas.
  logger.error("notification.delivery_gave_up", {
    reason: "Um e-mail ou aviso para um cliente falhou em todas as tentativas e não foi entregue.",
    deliveryId: delivery.id,
    queue: QUEUE_NAMES.notificationDelivery,
    event: delivery.event,
    channel: delivery.channel,
    attempt: delivery.attempts + 1,
    diagnostic: result.error,
  });
}

/** A bookkeeping failure (the database) must not drop the batch; the lease expires and it retries. */
async function attemptSafely(
  dependencies: NotificationDeliveryDependencies,
  channels: ReadonlyMap<string, NotificationChannel>,
  delivery: DueNotificationDelivery,
  now: Date,
): Promise<AttemptResult["status"] | null> {
  const channel = channels.get(delivery.channel);
  if (channel === undefined) {
    return null;
  }
  try {
    const result = await tryDeliver(channel, delivery);
    await recordResult(dependencies.database, delivery, result, now);
    return result.status;
  } catch (error) {
    logger.error("notification.delivery_bookkeeping_failed", { deliveryId: delivery.id, error });
    return null;
  }
}

function summarize(statuses: readonly (AttemptResult["status"] | null)[]) {
  return {
    sent: statuses.filter((status) => status === "sent").length,
    failed: statuses.filter((status) => status === "failed").length,
    skipped: statuses.filter((status) => status === "skipped").length,
    postponed: statuses.filter((status) => status === "postponed").length,
  };
}

/** A failed sweep is retried on the next interval; it must not stop the deliveries. */
async function sweepLateShipments(dependencies: NotificationDeliveryDependencies, now: Date) {
  try {
    const queued = await queueLateShipmentNotices(dependencies.database, {
      now,
      tenantId: dependencies.tenantId,
    });
    if (queued > 0) {
      logger.info("notification.late_shipments_queued", { queued });
    }
  } catch (error) {
    logger.error("notification.late_sweep_failed", { error });
  }
}

/** As the late sweep: a failure waits for the next interval and never stops the deliveries. */
async function sweepUnpaidSuppliers(dependencies: NotificationDeliveryDependencies, now: Date) {
  try {
    const queued = await queueSupplierPaymentReminders(dependencies.database, {
      now,
      tenantId: dependencies.tenantId,
    });
    if (queued > 0) {
      logger.info("notification.supplier_payment_reminders_queued", { queued });
    }
  } catch (error) {
    logger.error("notification.supplier_payment_sweep_failed", { error });
  }
}

/**
 * Sends due e-mail and push notifications, recording each attempt with its retry time, and now
 * and then queues notices for parcels that just became late or left without being paid.
 */
export function createNotificationDeliveryProcessor(
  dependencies: NotificationDeliveryDependencies,
) {
  const currentTime = dependencies.now ?? (() => new Date());
  const channels = new Map<string, NotificationChannel>(
    [
      createEmailChannel(
        dependencies.sendEmail,
        dependencies.appUrl,
        dependencies.emailAttachments,
      ),
      createPushChannel(),
    ].map((channel) => [channel.name, channel]),
  );

  let lastSweptAt = 0;

  return async function processNotificationDeliveries(): Promise<NotificationDeliverySummary> {
    const now = currentTime();
    if (now.getTime() - lastSweptAt >= LATE_SWEEP_INTERVAL_MILLISECONDS) {
      lastSweptAt = now.getTime();
      await sweepLateShipments(dependencies, now);
      await sweepUnpaidSuppliers(dependencies, now);
    }
    const deliveries = await claimDueNotificationDeliveries(dependencies.database, {
      tenantId: dependencies.tenantId,
      now,
      limit: BATCH_SIZE,
      leaseMilliseconds: LEASE_MILLISECONDS,
    });
    const statuses = await Promise.all(
      deliveries.map(async (delivery) => attemptSafely(dependencies, channels, delivery, now)),
    );
    return summarize(statuses);
  };
}
