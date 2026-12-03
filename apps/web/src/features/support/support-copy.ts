import { SUPPORT_HOURS_TEXT } from "@/features/support/response-time";

/**
 * The promise under the send button, in the same words as every other support screen. The
 * out-of-hours notice goes on a line of its own (`outOfHoursNotice`).
 */
export function responsePromise(priority: "normal" | "high"): string {
  const when = `${SUPPORT_HOURS_TEXT} A resposta chega aqui e nas notificações.`;
  if (priority === "high") {
    return `Casos como o seu são respondidos primeiro. ${when}`;
  }
  return when;
}
