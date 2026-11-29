import {
  CUSTOMER_ISSUE_KINDS,
  ISSUE_QUEUES,
  type CustomerIssueKind,
  type CustomerIssuesSearch,
  type IssueQueue,
} from "@sellbridge/shared/schemas";
import { Link } from "@tanstack/react-router";
import { CustomerIssueRow } from "@/components/admin/customer-issue-row";
import { IssueTriageControls } from "@/components/admin/issue-triage-controls";
import type { FilterGroupSpec, FilterSelection } from "@/components/data/list-toolbar";
import { ChecklistDoneIcon } from "@/components/reports/attention-icons";
import { EmptyState } from "@/components/feedback/empty-state";
import { AdminRows, AdminStatus } from "@/components/admin-console";
import type {
  CustomerIssueEntry,
  IssueCounts,
  QueueCounts,
} from "@/features/admin/customer-ranking";
import { ISSUE_KIND_LABELS } from "@/features/admin/issue-copy";
import { formatAbsoluteTime } from "@/lib/relative-time";

const ALL_KINDS = "all";

const QUEUE_LABELS: Record<IssueQueue, string> = {
  open: "Abertas",
  mine: "Comigo",
  snoozed: "Adiadas",
};

const EMPTY_QUEUE: Record<IssueQueue, { title: string; description: string }> = {
  open: {
    title: "Fila zerada",
    description: "Nenhuma loja, publicação, chamado ou cliente parado esperando por você.",
  },
  mine: {
    title: "Nada com você",
    description: "Assuma uma pendência da fila para acompanhá-la aqui.",
  },
  snoozed: {
    title: "Nada adiado",
    description: "Pendências adiadas voltam sozinhas para a fila quando o prazo acaba.",
  },
};

function withCount(label: string, count: number | undefined): string {
  return count === undefined ? label : `${label} · ${count}`;
}

/** "Tipo de pendência", each kind with how many customers have it; shared by list and inbox. */
export function issueKindGroup(
  issue: CustomerIssueKind | undefined,
  counts: IssueCounts | undefined,
): FilterGroupSpec {
  return {
    key: "issue",
    label: "Tipo de pendência",
    options: [
      { value: ALL_KINDS, label: "Todos os tipos" },
      ...CUSTOMER_ISSUE_KINDS.map((option) => ({
        value: option,
        label: withCount(ISSUE_KIND_LABELS[option], counts?.[option]),
      })),
    ],
    value: issue ?? ALL_KINDS,
    defaultValue: ALL_KINDS,
  };
}

/** The kind of issue a "Filtros" panel applied, or undefined for all of them. */
export function appliedIssueKind(value: string | undefined): CustomerIssueKind | undefined {
  return CUSTOMER_ISSUE_KINDS.find((option) => option === value);
}

/** The inbox's "Filtros": the queue and the kind of issue, each option with its count. */
export function issueFilterGroups(
  search: Pick<CustomerIssuesSearch, "queue" | "issue">,
  counts: { queues: QueueCounts; kinds: IssueCounts } | undefined,
): FilterGroupSpec[] {
  const queue: FilterGroupSpec = {
    key: "queue",
    label: "Fila",
    options: ISSUE_QUEUES.map((option) => ({
      value: option,
      label: withCount(QUEUE_LABELS[option], counts?.queues[option]),
    })),
    value: search.queue,
    defaultValue: "open",
  };
  return [queue, issueKindGroup(search.issue, counts?.kinds)];
}

/** The search patch for what the inbox's "Filtros" panel applied. */
export function issueFilterPatch(
  groups: FilterSelection["groups"],
): Pick<CustomerIssuesSearch, "queue" | "issue"> {
  return {
    queue: ISSUE_QUEUES.find((option) => option === groups.queue) ?? "open",
    issue: appliedIssueKind(groups.issue),
  };
}

/** The queue's name for the panel title ("Abertas", "Comigo", "Adiadas"). */
export function queueLabel(queue: IssueQueue): string {
  return QUEUE_LABELS[queue];
}

function QueueClear({ queue }: { queue: IssueQueue }) {
  const copy = EMPTY_QUEUE[queue];
  return (
    <EmptyState bare icon={ChecklistDoneIcon} title={copy.title} description={copy.description} />
  );
}

interface EntryProps {
  entry: CustomerIssueEntry;
  adminId: string;
  /** The server only puts still-sleeping issues in the snoozed queue. */
  snoozed: boolean;
}

/** Who took the issue and until when it sleeps, so two people never work on the same thing. */
function TriageStatuses({ entry, adminId, snoozed }: EntryProps) {
  const { triage } = entry;
  if (triage === null) {
    return null;
  }
  const snoozedUntil = snoozed ? triage.snoozedUntil : null;
  const isMine = triage.assigneeId === adminId;
  return (
    <>
      {triage.assigneeId === null ? null : (
        <AdminStatus
          tone={isMine ? "info" : "neutral"}
          label={isMine ? "Com você" : `Com ${triage.assigneeName ?? "outra pessoa da equipe"}`}
        />
      )}
      {snoozedUntil === null ? null : (
        <AdminStatus tone="neutral" label={`Volta em ${formatAbsoluteTime(snoozedUntil)}`} />
      )}
    </>
  );
}

function CustomerContext({ entry, adminId, snoozed }: EntryProps) {
  const { customer } = entry;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Link
        to="/admin/clientes/$userId"
        params={{ userId: customer.id }}
        className="font-medium text-foreground underline-offset-4 hover:underline"
      >
        {customer.name}
      </Link>
      <TriageStatuses entry={entry} adminId={adminId} snoozed={snoozed} />
    </span>
  );
}

/**
 * The team's work queue: every open problem across customers, the most urgent kind first and,
 * inside a kind, the weakest account first. Each row can be taken, snoozed or resolved.
 */
export function CustomerIssuesInbox({
  entries,
  queue,
  adminId,
}: {
  entries: readonly CustomerIssueEntry[];
  queue: IssueQueue;
  adminId: string;
}) {
  const snoozed = queue === "snoozed";
  if (entries.length === 0) {
    return <QueueClear queue={queue} />;
  }
  return (
    <AdminRows label="Pendências da fila">
      {entries.map((entry) => (
        <CustomerIssueRow
          key={`${entry.customer.id}-${entry.issue.kind}`}
          customer={entry.customer}
          issue={entry.issue}
          context={<CustomerContext entry={entry} adminId={adminId} snoozed={snoozed} />}
          controls={
            <IssueTriageControls
              userId={entry.customer.id}
              issue={entry.issue.kind}
              triage={entry.triage}
              adminId={adminId}
              snoozed={snoozed}
            />
          }
        />
      ))}
    </AdminRows>
  );
}
