export type TodayView = "loading" | "clear" | "list";

/**
 * What "Para hoje" shows. While the counts load it cannot know there is nothing to do, so it
 * never says "Tudo em dia" before the answer (it flashed on every first load).
 */
export function todayView(countsPending: boolean, itemCount: number): TodayView {
  if (itemCount > 0) {
    return "list";
  }
  return countsPending ? "loading" : "clear";
}
