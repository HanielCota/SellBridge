/** Only the latest lines of a long thread enter one by one; the older ones are already there. */
const ANIMATED_RECENT_LINES = 7;
const STEP_BETWEEN_LINES_IN_MS = 50;

/**
 * When a thread line starts entering, in ms, or null when it shows without motion. Lines on the
 * first paint enter in order, only the latest ones; a line that arrives later (a reply just sent)
 * enters at once.
 */
export function threadLineDelayInMs(
  index: number,
  lineCount: number,
  arrivedAfterFirstPaint: boolean,
): number | null {
  if (arrivedAfterFirstPaint) return 0;
  const firstAnimated = Math.max(0, lineCount - ANIMATED_RECENT_LINES);
  if (index < firstAnimated) return null;
  return (index - firstAnimated) * STEP_BETWEEN_LINES_IN_MS;
}
