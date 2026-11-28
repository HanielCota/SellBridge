import { Icon } from "@/components/icons/icon";
import { ISSUE_SEVERITY, type CustomerIssue } from "@sellbridge/shared/customer-health";
import type { ReactNode } from "react";
import { CustomerIssueAction } from "@/components/admin/customer-issue-action";
import { ISSUE_ICONS, SEVERITY_ICON_COLOR } from "@/components/admin/issue-style";
import { describeIssue } from "@/features/admin/issue-copy";
import { cn } from "@/lib/utils";

/**
 * One problem as a row of a flush admin panel: its mark, what is wrong, and the button that fixes
 * it. On narrow screens the buttons drop under the text instead of squeezing it.
 */
export function CustomerIssueRow({
  customer,
  issue,
  context,
  controls,
}: {
  customer: { id: string; email: string; banned: boolean };
  issue: CustomerIssue;
  /** Extra line under the description, e.g. whose problem it is in the shared queue. */
  context?: ReactNode;
  /** Extra buttons before the main action, e.g. taking or snoozing it in the queue. */
  controls?: ReactNode;
}) {
  const shownIcon = ISSUE_ICONS[issue.kind];
  const copy = describeIssue(issue);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3 sm:flex-nowrap">
      <Icon
        icon={shownIcon}
        aria-hidden="true"
        className={cn("size-4.5 shrink-0", SEVERITY_ICON_COLOR[ISSUE_SEVERITY[issue.kind]])}
      />
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-sm font-medium">{copy.title}</p>
        <p className="text-footnote text-muted-foreground">{copy.description}</p>
        {context === undefined ? null : (
          <div className="mt-1.5 text-footnote text-muted-foreground">{context}</div>
        )}
      </div>
      <div className="ms-auto flex shrink-0 items-center gap-1">
        {controls}
        <CustomerIssueAction customer={customer} issue={issue} />
      </div>
    </li>
  );
}
