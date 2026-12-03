import { CheckCircleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type {
  CompletenessIssue,
  CompletenessReport,
} from "@sellbridge/shared/supplier-panel-catalog-completeness";
import { useState } from "react";
import { withoutBlocking } from "@/features/supplier-panel/catalog/completeness-issues";
import { cn } from "@/lib/utils";
import { TERM_HINTS } from "@/components/icons/action-icons";
import { HintedText } from "@/components/ui/hint";

function barTone(report: CompletenessReport): string {
  // Missing items are amber, not red: nothing is wrong yet, the product just is not ready.
  return report.score === 100 ? "bg-emerald-600 dark:bg-emerald-500" : "bg-amber-500";
}

const VISIBLE_ISSUES = 4;

function IssueList({
  title,
  hint,
  issues,
  tone,
  onFix,
}: {
  title: string;
  hint: string;
  issues: readonly CompletenessIssue[];
  tone: "danger" | "warning";
  onFix: (field: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  if (issues.length === 0) {
    return null;
  }
  const shown = expanded ? issues : issues.slice(0, VISIBLE_ISSUES);
  const hidden = issues.length - shown.length;
  return (
    <div className="space-y-2">
      <h3
        className={cn(
          "text-footnote font-semibold",
          tone === "danger" ? "text-destructive" : "text-amber-700 dark:text-amber-400",
        )}
      >
        <HintedText label={hint} className="hinted-term">
          {title} · {issues.length}
        </HintedText>
      </h3>
      <ul className="motion-list space-y-1 [--enter-delay:120ms]">
        {shown.map((issue) => (
          <li key={`${issue.field}-${issue.rule}`}>
            <button
              type="button"
              onClick={() => onFix(issue.field)}
              className="w-full rounded-lg px-2 py-1.5 text-left text-sm transition-colors select-none hover:bg-muted active:bg-muted outline-none focus-visible:ring-4 focus-visible:ring-ring/30"
            >
              {issue.message}
            </button>
          </li>
        ))}
      </ul>
      {hidden > 0 ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="px-2 text-footnote font-medium text-brand-text outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          Mostrar mais {hidden}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Live score while the supplier types, with what stops publishing kept apart from what only
 * makes the listing better. Each line jumps to its field.
 */
export function CompletenessMeter({
  report,
  onFix,
}: {
  report: CompletenessReport;
  onFix: (field: string) => void;
}) {
  return (
    <section aria-labelledby="completeness-title" className="space-y-4">
      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="completeness-title" className="section-title">
            Pronto para publicar
          </h2>
          <span className="text-2xl font-semibold tracking-tight tabular-nums">
            {report.score}%
          </span>
        </div>
        <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              "h-full rounded-full transition-[width] duration-300 ease-out-strong motion-reduce:transition-none",
              barTone(report),
            )}
            style={{ width: `${report.score}%` }}
          />
        </div>
      </div>
      <IssueList
        title="Impede publicar"
        hint={TERM_HINTS.blockingIssues}
        issues={report.blocking}
        tone="danger"
        onFix={onFix}
      />
      <IssueList
        title="Para emitir nota"
        hint="Dados que a nota fiscal precisa. O produto continua à venda enquanto você completa."
        issues={report.fiscal}
        tone="warning"
        onFix={onFix}
      />
      <IssueList
        title="Melhora o anúncio"
        hint={TERM_HINTS.improvementIssues}
        issues={withoutBlocking(report.improvements, report.blocking)}
        tone="warning"
        onFix={onFix}
      />
      {report.blocking.length === 0 &&
      report.improvements.length === 0 &&
      report.fiscal.length === 0 ? (
        <NothingPending />
      ) : null}
    </section>
  );
}

function NothingPending() {
  return (
    <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400">
      <Icon icon={CheckCircleIcon} className="size-4" aria-hidden="true" />
      Nada pendente.
    </p>
  );
}
