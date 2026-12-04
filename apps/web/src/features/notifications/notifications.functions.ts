import {
  clearNotifications,
  findBillingTenantCreatedAt,
  listNotificationEvents,
  listNotificationPreferences,
  markNotificationsSeen,
} from "@sellbridge/database/repositories";
import { createServerFn } from "@tanstack/react-start";
import { findBillingNotice } from "@/features/billing/billing.server";
import { loadOnboardingState } from "@/features/onboarding/setup-progress.server";
import { buyerQuestionsEnabled } from "@/lib/server/buyer-questions-switch";
import { database } from "@/lib/server/database";
import { accountMiddleware } from "@/lib/server/middleware";
import { reviewableSince } from "@/features/orders/review-window";
import { buildNotificationFeed } from "./notification-feed";
import { hiddenNotificationKinds } from "./notification-preferences";
import { presentNotificationFeed } from "./notification-presenter";
import { setupReminderEvents } from "./setup-reminders";

/** The reseller's setup reminders; a supplier profile has its own list in the panel header. */
async function loadSetupReminders(
  context: { tenantId: string; userId: string; profileKind: string },
  clearedAt: Date | null,
) {
  if (context.profileKind !== "seller") {
    return [];
  }
  const [progress, billing, accountCreatedAt] = await Promise.all([
    loadOnboardingState(context.tenantId, context.userId),
    findBillingNotice(context.tenantId),
    findBillingTenantCreatedAt(database, context.tenantId),
  ]);
  return setupReminderEvents({ progress, billing, accountCreatedAt, clearedAt, now: new Date() });
}

export const getNotifications = createServerFn({ method: "GET" })
  .middleware([accountMiddleware])
  .handler(async ({ context }) => {
    const [{ events, seenAt, clearedAt }, preferences] = await Promise.all([
      listNotificationEvents(database, {
        tenantId: context.tenantId,
        userId: context.userId,
        reviewableSince: reviewableSince(new Date()),
      }),
      listNotificationPreferences(database, context.userId),
    ]);
    // Kinds turned off in Perfil › Notificações neither show nor count as unread.
    const hidden = hiddenNotificationKinds(preferences);
    const reminders = await loadSetupReminders(context, clearedAt);
    // Switched off, questions already stored link to a page that is gone.
    const questionsOff = !buyerQuestionsEnabled();
    const shown = [...events, ...reminders].filter(
      (event) => !hidden.has(event.kind) && !(questionsOff && event.kind === "buyer_question"),
    );
    return presentNotificationFeed(buildNotificationFeed(shown, seenAt));
  });

export const markNotificationsSeenFn = createServerFn({ method: "POST" })
  .middleware([accountMiddleware])
  .handler(async ({ context }) => {
    await markNotificationsSeen(database, { userId: context.userId, tenantId: context.tenantId });
    return { ok: true };
  });

export const clearNotificationsFn = createServerFn({ method: "POST" })
  .middleware([accountMiddleware])
  .handler(async ({ context }) => {
    await clearNotifications(database, { userId: context.userId, tenantId: context.tenantId });
    return { ok: true };
  });
