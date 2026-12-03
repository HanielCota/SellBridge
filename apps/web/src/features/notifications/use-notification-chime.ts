import { useEffect, useRef, useState } from "react";
import {
  isNotificationSoundReady,
  playNotificationSound,
  unlockNotificationSound,
} from "@/lib/notification-sound";
import { chimeOnce, claimChime } from "./chime-gap";
import type { AppNotification } from "./notification-presenter";
import { isNotificationSoundOn } from "./notification-sound-preference";

function newestTime(items: AppNotification[]): number {
  let newest = 0;
  for (const item of items) {
    newest = Math.max(newest, new Date(item.at).getTime());
  }
  return newest;
}

/**
 * Chimes when a poll brings a notification newer than any seen so far, and returns how many
 * times that happened so the bell can swing each time. The first load only sets the baseline,
 * so opening the app stays quiet. The sound plays once for all open tabs and then waits
 * (chime-gap.ts); a reseller who muted it hears nothing, but the bell still swings.
 */
export function useNotificationChime(items: AppNotification[] | undefined): number {
  const baseline = useRef<number | null>(null);
  const [arrivals, setArrivals] = useState(0);

  useEffect(() => {
    window.addEventListener("pointerdown", unlockNotificationSound);
    window.addEventListener("keydown", unlockNotificationSound);
    return () => {
      window.removeEventListener("pointerdown", unlockNotificationSound);
      window.removeEventListener("keydown", unlockNotificationSound);
    };
  }, []);

  useEffect(() => {
    if (items === undefined) {
      return;
    }
    const newest = newestTime(items);
    const previous = baseline.current;
    baseline.current = Math.max(previous ?? 0, newest);
    if (previous === null || newest <= previous) {
      return;
    }
    setArrivals((count) => count + 1);
    chimeOnce({
      soundOn: isNotificationSoundOn(),
      audioReady: isNotificationSoundReady(),
      claim: claimChime,
      play: playNotificationSound,
    });
  }, [items]);

  return arrivals;
}
