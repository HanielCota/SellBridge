import type { FeeChannel } from "@sellbridge/shared/channel-fees";
import { notificationContentSchema } from "@sellbridge/shared/notification-content";
import {
  marketplaceFeeRaisedContent,
  type NotificationEventName,
} from "@sellbridge/shared/notification-events";
import { and, desc, eq, gte } from "drizzle-orm";
import type { Database } from "../client.ts";
import { member, notificationDeliveries } from "../schema/index.ts";
import { notifyWorkspace } from "./notification-producers.ts";

const FEE_RAISED: NotificationEventName = "marketplace_fee_raised";

export interface MarketplaceFeeRise {
  tenantId: string;
  channel: FeeChannel;
  /** Names the rise, such as the month it was read in: the same one never notifies twice. */
  change: string;
}

/**
 * Tells the workspace once that a marketplace raised its fee. No live data shows a past rise, so
 * the bell's copy is stored too, already delivered. Returns whether anyone heard it now.
 */
export async function notifyMarketplaceFeeRise(
  database: Database,
  rise: MarketplaceFeeRise,
): Promise<boolean> {
  const { tenantId, channel, change } = rise;
  const content = marketplaceFeeRaisedContent(channel);
  const dedupeKey = `marketplace-fee:${channel}:raised:${change}`;
  return await database.transaction(async (transaction) => {
    const members = await transaction
      .select({ userId: member.userId })
      .from(member)
      .where(eq(member.organizationId, tenantId));
    if (members.length === 0) {
      return false;
    }
    const told = await transaction
      .insert(notificationDeliveries)
      .values(
        members.map(({ userId }) => ({
          tenantId,
          recipientId: userId,
          event: FEE_RAISED,
          channel: "in_app" as const,
          dedupeKey,
          content,
          status: "sent" as const,
          sentAt: new Date(),
        })),
      )
      .onConflictDoNothing()
      .returning({ id: notificationDeliveries.id });
    await notifyWorkspace(transaction, { tenantId, event: FEE_RAISED, dedupeKey, content });
    return told.length > 0;
  });
}

/** A marketplace that raised its fee, worded when it was noticed. */
export interface MarketplaceFeeRaisedEvent {
  kind: "marketplace_fee_raised";
  entityId: string;
  at: Date;
  title: string;
  detail: string;
}

/** The fee rises the person was told about in the workspace, newest first. */
export async function marketplaceFeeRaisedEvents(
  database: Database,
  scope: { tenantId: string; userId: string; since: Date; limit: number },
): Promise<MarketplaceFeeRaisedEvent[]> {
  const rows = await database
    .select({
      entityId: notificationDeliveries.id,
      at: notificationDeliveries.createdAt,
      content: notificationDeliveries.content,
    })
    .from(notificationDeliveries)
    .where(
      and(
        eq(notificationDeliveries.tenantId, scope.tenantId),
        eq(notificationDeliveries.recipientId, scope.userId),
        eq(notificationDeliveries.channel, "in_app"),
        eq(notificationDeliveries.event, FEE_RAISED),
        gte(notificationDeliveries.createdAt, scope.since),
      ),
    )
    .orderBy(desc(notificationDeliveries.createdAt))
    .limit(scope.limit);
  return rows.flatMap(({ entityId, at, content }) => {
    const parsed = notificationContentSchema.safeParse(content);
    if (!parsed.success) {
      return [];
    }
    const { subject: title, preview: detail } = parsed.data;
    return [{ kind: "marketplace_fee_raised" as const, entityId, at, title, detail }];
  });
}
