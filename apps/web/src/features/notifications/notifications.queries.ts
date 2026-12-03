import { queryOptions } from "@tanstack/react-query";
import { getNotificationPreferences } from "./notification-preferences.functions";
import { getNotifications } from "./notifications.functions";

const ONE_MINUTE = 60_000;

export const notificationsQueryOptions = () =>
  queryOptions({
    queryKey: ["notifications"],
    queryFn: () => getNotifications(),
    refetchInterval: ONE_MINUTE,
    // A sale arriving while the seller is on another tab still chimes; the shared gap in
    // chime-gap.ts keeps several open tabs to one sound.
    refetchIntervalInBackground: true,
  });

export const notificationPreferencesQueryOptions = () =>
  queryOptions({
    queryKey: ["notification-preferences"],
    queryFn: () => getNotificationPreferences(),
  });
