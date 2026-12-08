import { useState } from "react";
import {
  CUSTOMER_ISSUE_KINDS,
  ISSUE_QUEUES,
  type CustomerIssueKind,
  type IssueQueue,
} from "@sellbridge/shared/schemas";
import { CustomerIssueGroupRow } from "@/components/admin/customer-issue-group-row";
import type { FilterGroupSpec } from "@/components/data/list-toolbar";
import { ChecklistDoneIcon } from "@/components/reports/attention-icons";
import { EmptyState } from "@/components/feedback/empty-state";
import { AdminRows } from "@/components/admin-console";
import type {
  CustomerIssueEntry,
  IssueCounts,
  QueueCounts,
} from "@/features/admin/customer-ranking";
import { groupIssuesByCustomer } from "@/features/admin/customer-issue-groups";
import { ISSUE_KIND_LABELS } from "@/features/admin/issue-copy";

const ALL_KINDS = "all";

const QUEUE_LABELS: Record<IssueQueue, string> = {
  open: "Abertas",
  mine: "Comigo",
  snoozed: "Adiadas",
};

const EMPTY_QUEUE: Record<IssueQueue, { title: string; description: string }> = {
  open: {
    title: "Nenhuma pendência agora. Tudo em dia.",
    description: "Quando um cliente precisar de ajuda, ele aparece aqui.",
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
  /** What the screen shows with no kind picked. */
  allKindsLabel = "Todos os tipos",
): FilterGroupSpec {
  return {
    key: "issue",
    label: "Tipo de pendência",
    options: [
      { value: ALL_KINDS, label: allKindsLabel },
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

/**
 * The queues as tabs over the list ("Abertas · 4", "Comigo · 1", "Adiadas · 0"), so the queue in
 * view is always on screen instead of inside "Filtros".
 */
export function QueueTabs({
  queue,
  counts,
  onChange,
}: {
  queue: IssueQueue;
  counts: QueueCounts | undefined;
  onChange: (queue: IssueQueue) => void;
}) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-wrap gap-1.5 border-0 p-0">
      <legend className="sr-only">Fila</legend>
      {ISSUE_QUEUES.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === queue}
          onClick={() => onChange(option)}
          className="flex h-11 items-center gap-1.5 rounded-xl bg-muted px-4 text-sm whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-selected aria-pressed:font-medium aria-pressed:text-selected-foreground"
        >
          {QUEUE_LABELS[option]}
          {counts === undefined ? null : <span className="tabular-nums">{counts[option]}</span>}
        </button>
      ))}
    </fieldset>
  );
}

function QueueClear({ queue }: { queue: IssueQueue }) {
  const copy = EMPTY_QUEUE[queue];
  return (
    <EmptyState bare icon={ChecklistDoneIcon} title={copy.title} description={copy.description} />
  );
}

/**
 * The team's work queue: one row per customer with every open problem of theirs, the customer with
 * the most urgent problem first and, among equals, the weakest account first.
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
  // The clock of the first render: how long each customer has waited.
  const [now] = useState(() => new Date());
  if (entries.length === 0) {
    return <QueueClear queue={queue} />;
  }

  return (
    <AdminRows label="Pendências da fila">
      {groupIssuesByCustomer(entries).map((group) => (
        <CustomerIssueGroupRow
          key={group.customer.id}
          group={group}
          adminId={adminId}
          snoozed={snoozed}
          now={now}
        />
      ))}
    </AdminRows>
  );
}
