import {
  TICKET_PRIORITY_LABELS,
  TICKET_STATUS_LABELS,
  type TicketPriority,
  type TicketStatus,
} from "@sellbridge/shared/schemas";
import { responseTiming } from "@sellbridge/shared/ticket-rules";
import { AdminStatus, type AdminTone } from "@/components/admin-console";
import { formatDuration } from "@/features/support/response-time";
import { useNow } from "@/hooks/use-now";

/*
 * The team's ticket states as `AdminStatus` pills: the inbox rows and the ticket header read the
 * same words in the same colors. Customer screens keep their own badges in components/support.
 */

const STATUS_TONES: Readonly<Record<TicketStatus, AdminTone>> = {
  open: "warning",
  answered: "info",
  closed: "neutral",
};

/** `labels`: a supplier conversation names its states from the reseller's side. */
export function TicketStateStatus({
  status,
  labels = TICKET_STATUS_LABELS,
}: {
  status: TicketStatus;
  labels?: Readonly<Record<TicketStatus, string>>;
}) {
  return <AdminStatus tone={STATUS_TONES[status]} label={labels[status]} />;
}

/** Less than this left on the clock and the deadline turns amber. */
const DUE_SOON_MILLISECONDS = 60 * 60_000;

interface DeadlineInput {
  status: TicketStatus;
  priority: TicketPriority;
  awaitingSince: Date | null;
}

/** How long until the team's answer is due, or how late it is; nothing when no clock runs. */
export function TicketDeadlineStatus({ status, priority, awaitingSince }: DeadlineInput) {
  const now = useNow();
  if (status !== "open") {
    return null;
  }
  const timing = responseTiming(awaitingSince, priority, now);
  if (timing.state === "none") {
    return null;
  }
  if (timing.state === "overdue") {
    return (
      <AdminStatus tone="danger" label={`Atrasado ${formatDuration(timing.lateMilliseconds)}`} />
    );
  }
  const soon = timing.remainingMilliseconds < DUE_SOON_MILLISECONDS;
  return (
    <AdminStatus
      tone={soon ? "warning" : "neutral"}
      label={`Vence em ${formatDuration(timing.remainingMilliseconds, Math.floor)}`}
    />
  );
}

const PRIORITY_TONES: Readonly<Record<TicketPriority, AdminTone>> = {
  low: "neutral",
  normal: "neutral",
  high: "warning",
  urgent: "danger",
};

/**
 * Only high and urgent call for attention; the rest read as plain words. `named`: outside a
 * "Prioridade" column the words say what they are ("Prioridade normal").
 */
export function TicketPriorityStatus({
  priority,
  named = false,
}: {
  priority: TicketPriority;
  named?: boolean;
}) {
  const word = TICKET_PRIORITY_LABELS[priority];
  const label = named ? `Prioridade ${word.toLowerCase()}` : word;
  if (PRIORITY_TONES[priority] === "neutral") {
    return <span className="text-sm text-muted-foreground">{label}</span>;
  }
  return <AdminStatus tone={PRIORITY_TONES[priority]} label={label} />;
}
