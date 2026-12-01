/** Eases out (fast start, soft landing): progress 0–1 in, 0–1 out. */
export function easeOutCubic(progress: number): number {
  const clamped = Math.min(1, Math.max(0, progress));
  return 1 - (1 - clamped) ** 3;
}

/**
 * The number shown at `progress` (0–1) of the way from `from` to `to`. Whole numbers (cents,
 * orders) stay whole, so the count never shows "R$ 12,345".
 */
export function countUpValue(from: number, to: number, progress: number): number {
  const value = from + (to - from) * easeOutCubic(progress);
  return Number.isInteger(from) && Number.isInteger(to) ? Math.round(value) : value;
}
