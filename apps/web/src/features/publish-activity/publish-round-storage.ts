import { z } from "zod";

/**
 * The round start kept in the browser, so the button can still say "12 publicados" after the
 * last listing went out and the page was reloaded. Keyed by user: support visits and shared
 * computers never mix rounds.
 */

const storedRoundSchema = z.object({ startedAt: z.iso.datetime() });

export interface RoundStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Keep the round for this page session when the browser denies persistent storage. */
export function roundStorageWithFallback(getStorage: () => RoundStorage): RoundStorage {
  const unsaved = new Map<string, string | null>();
  return {
    getItem(key) {
      if (unsaved.has(key)) {
        return unsaved.get(key) ?? null;
      }
      try {
        return getStorage().getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      try {
        getStorage().setItem(key, value);
        unsaved.delete(key);
      } catch {
        unsaved.set(key, value);
      }
    },
    removeItem(key) {
      try {
        getStorage().removeItem(key);
        unsaved.delete(key);
      } catch {
        unsaved.set(key, null);
      }
    },
  };
}

export function publishRoundKey(userId: string): string {
  return `sellbridge.publish-round.${userId}`;
}

export function readRoundStart(storage: RoundStorage, userId: string): string | null {
  const raw = storage.getItem(publishRoundKey(userId));
  if (raw === null) {
    return null;
  }
  try {
    const parsed = storedRoundSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.startedAt : null;
  } catch {
    // A value another version wrote: forget it, the server still knows what is going out.
    storage.removeItem(publishRoundKey(userId));
    return null;
  }
}

export function writeRoundStart(storage: RoundStorage, userId: string, startedAt: string): void {
  storage.setItem(publishRoundKey(userId), JSON.stringify({ startedAt }));
}

export function clearRoundStart(storage: RoundStorage, userId: string): void {
  storage.removeItem(publishRoundKey(userId));
}

export interface RoundSnapshot {
  inProgress: number;
  total: number;
  roundStartedAt: string | null;
}

/**
 * The start to keep after a refresh: the server's while anything is going out, the same one while
 * the finished result waits to be dismissed, none once the round holds nothing.
 */
export function nextRoundStart(kept: string | null, snapshot: RoundSnapshot): string | null {
  if (snapshot.total === 0) {
    return null;
  }
  if (snapshot.inProgress > 0) {
    return snapshot.roundStartedAt;
  }
  return kept;
}
