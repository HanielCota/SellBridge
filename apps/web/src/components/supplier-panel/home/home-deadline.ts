import { BRAZIL_TIME_ZONE, brazilDay } from "@sellbridge/shared/brazil-time";
import { shortCountdownLabel, type QueueDeadline } from "@sellbridge/shared/supplier-panel-orders";

const CLOCK = new Intl.DateTimeFormat("pt-BR", {
  timeZone: BRAZIL_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
});
const SHORT_DATE = new Intl.DateTimeFormat("pt-BR", {
  timeZone: BRAZIL_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
});
const DAY_IN_MILLISECONDS = 24 * 60 * 60 * 1000;

const VERBS: Record<QueueDeadline["kind"], string> = { accept: "Aceitar", dispatch: "Postar" };

function dayWord(at: Date, now: Date): string {
  const day = brazilDay(at);
  if (day === brazilDay(now)) {
    return "hoje";
  }
  if (day === brazilDay(new Date(now.getTime() + DAY_IN_MILLISECONDS))) {
    return "amanhã";
  }
  return SHORT_DATE.format(at);
}

/** "até hoje, 21:30"; a deadline at midnight is the end of the day before, not "amanhã, 00:00". */
function untilLabel(at: Date, now: Date): string {
  const clock = CLOCK.format(at);
  if (clock === "00:00") {
    const lastMinute = new Date(at.getTime() - 60_000);
    return `até o fim de ${dayWord(lastMinute, now)}`;
  }
  return `até ${dayWord(at, now)}, ${clock}`;
}

/**
 * The deadline in words on the home: what to do and in how long ("Postar em 11 h 32 min"),
 * then by when on the clock ("até hoje, 21:30"). A late one keeps "Atrasado há 3 h" alone.
 */
export function homeDeadlineLines(
  deadline: QueueDeadline | null,
  now: Date,
): { main: string; until: string | null } {
  const remainingMilliseconds = deadline === null ? null : deadline.at.getTime() - now.getTime();
  const label = shortCountdownLabel({ deadline, remainingMilliseconds });
  if (deadline === null || remainingMilliseconds === null || remainingMilliseconds <= 0) {
    return { main: label, until: null };
  }
  return {
    main: label.replace(/^Em /, `${VERBS[deadline.kind]} em `),
    until: untilLabel(deadline.at, now),
  };
}
