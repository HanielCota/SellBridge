import { Link } from "@tanstack/react-router";
import { AdminStatus } from "@/components/admin-console";
import { CustomerIssueAction } from "@/components/admin/customer-issue-action";
import { CustomerIssueMenu } from "@/components/admin/customer-issue-menu";
import { HealthRing } from "@/components/admin/health-ring";
import { SEVERITY_TONE } from "@/components/admin/issue-style";
import {
  issuePillLabel,
  ownerLabel,
  waitedFor,
  waitInfo,
  type CustomerIssueGroup,
} from "@/features/admin/customer-issue-groups";
import { initials } from "@/lib/initials";
import { formatAbsoluteTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";

interface GroupRowProps {
  group: CustomerIssueGroup;
  adminId: string;
  /** The server only puts still-sleeping issues in the snoozed queue. */
  snoozed: boolean;
  now: Date;
}

function snoozedUntil(group: CustomerIssueGroup): Date | null {
  return group.entries.find((entry) => entry.triage?.snoozedUntil)?.triage?.snoozedUntil ?? null;
}

function Who({ group, snoozed }: Pick<GroupRowProps, "group" | "snoozed">) {
  const until = snoozed ? snoozedUntil(group) : null;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <HealthRing score={group.score} />
      <div className="min-w-0">
        <Link
          to="/admin/clientes/$userId"
          params={{ userId: group.customer.id }}
          className="block truncate font-semibold underline-offset-4 hover:underline"
        >
          {group.customer.name}
        </Link>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {group.entries.map((entry) => (
            <AdminStatus
              key={entry.issue.kind}
              tone={SEVERITY_TONE[entry.severity]}
              label={issuePillLabel(entry.issue)}
            />
          ))}
          {until === null ? null : (
            <AdminStatus tone="neutral" label={`Volta em ${formatAbsoluteTime(until)}`} />
          )}
        </div>
      </div>
    </div>
  );
}

function Owner({ group, adminId }: Pick<GroupRowProps, "group" | "adminId">) {
  const label = ownerLabel(group, adminId);
  if (label === "Ninguém assumiu") {
    return <span className="text-sm text-muted-foreground">{label}</span>;
  }
  if (label === "Com você") {
    return <span className="text-sm font-medium">{label}</span>;
  }
  return (
    <span className="flex min-w-0 items-center gap-2 text-sm">
      <span
        aria-hidden="true"
        className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold"
      >
        {initials(label.replace(/^Com /, ""))}
      </span>
      <span className="truncate">{label}</span>
    </span>
  );
}

function Wait({ group, now }: Pick<GroupRowProps, "group" | "now">) {
  const wait = waitInfo(group, now);
  if (wait === null) {
    return <span aria-hidden="true" />;
  }
  return (
    <span className="text-sm">
      <span className={cn("block font-semibold", wait.late && "text-destructive")}>
        Espera {waitedFor(wait.since, now)}
      </span>
      <span className="block text-xs text-muted-foreground">
        {wait.late ? "passou do prazo" : "dentro do prazo"}
      </span>
    </span>
  );
}

/**
 * One customer of the pending-issues inbox: their account score, name and every problem as a
 * pill, who has them, how long they have waited, the button for the most urgent problem and "⋯".
 */
export function CustomerIssueGroupRow({ group, adminId, snoozed, now }: GroupRowProps) {
  const [lead] = group.entries;
  return (
    <li className="grid items-center gap-x-5 gap-y-3 px-5 py-4 md:grid-cols-[minmax(0,1fr)_11rem_9rem_auto]">
      <Who group={group} snoozed={snoozed} />
      <Owner group={group} adminId={adminId} />
      <Wait group={group} now={now} />
      <div className="flex items-center justify-end gap-1">
        {lead === undefined ? null : (
          <CustomerIssueAction customer={group.customer} issue={lead.issue} />
        )}
        <CustomerIssueMenu group={group} adminId={adminId} snoozed={snoozed} />
      </div>
    </li>
  );
}
