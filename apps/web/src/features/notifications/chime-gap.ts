/** After a chime, new notifications stay quiet for this long, in every open tab. */
export const CHIME_GAP_IN_MS = 2 * 60 * 1000;

// Shared by the browser's tabs, so the first tab to chime silences the others for the gap.
const LAST_CHIME_KEY = "sellbridge-notification-last-chime";

/** Whether a chime may play now, given when the last one played (null: never). */
export function isChimeAllowed(nowInMs: number, lastChimeAtInMs: number | null): boolean {
  if (lastChimeAtInMs === null) return true;
  // A clock moved backwards must not mute the bell for good.
  if (lastChimeAtInMs > nowInMs) return true;
  return nowInMs - lastChimeAtInMs >= CHIME_GAP_IN_MS;
}

function readLastChimeAt(): number | null {
  try {
    const stored = localStorage.getItem(LAST_CHIME_KEY);
    if (stored === null) return null;
    const value = Number(stored);
    return Number.isFinite(value) ? value : null;
  } catch {
    // Storage may be unavailable (private mode): this tab then decides on its own.
    return null;
  }
}

function writeLastChimeAt(nowInMs: number): void {
  try {
    localStorage.setItem(LAST_CHIME_KEY, String(nowInMs));
  } catch {
    // Storage may be unavailable (private mode): other tabs cannot be told, they may chime too.
  }
}

/**
 * Plays the chime in this tab when it may: sound on, audio unlocked here, and no tab chimed
 * within the gap. A tab that cannot sound never claims the chime, or it would silence the tab
 * that can.
 */
export function chimeOnce(chime: {
  soundOn: boolean;
  audioReady: boolean;
  claim: () => boolean;
  play: () => void;
}): boolean {
  if (!chime.soundOn || !chime.audioReady) return false;
  if (!chime.claim()) return false;
  chime.play();
  return true;
}

/** Claims the next chime for this tab: true (and the gap starts) when no tab chimed lately. */
export function claimChime(nowInMs: number = Date.now()): boolean {
  if (!isChimeAllowed(nowInMs, readLastChimeAt())) return false;
  writeLastChimeAt(nowInMs);
  return true;
}
