import {
  AlarmIcon,
  AltArrowRightIcon,
  GraphUpIcon,
  HelpIcon,
  InboxIcon,
  ListArrowDownIcon,
} from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type {
  HealthMetricKey,
  SupportPerformanceReport,
} from "@sellbridge/shared/support-performance";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AdminPanel } from "@/components/admin-console";
import { ChecklistDoneIcon } from "@/components/reports/attention-icons";
import { buttonVariants } from "@/components/ui/button";
import { healthActions, type HealthAction } from "@/features/support/performance-actions";
import { remainingQueueItems } from "@/features/support/performance-next-steps";
import { attentionCopy, type AttentionTone } from "@/features/support/performance-story";
import { cn } from "@/lib/utils";

/*
 * "Precisa de você": everything only the coordination can act on, in one list. First the steps
 * that bring a target back (numbered, most urgent first), then what else waits in the queue.
 * A queue item a step already covers is not repeated.
 */

const QUEUE_ROWS = 5;

const ROW =
  "flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-[background-color,box-shadow] duration-100 outline-none hover:row-lift focus-visible:ring-3 focus-visible:ring-ring/50";

/** A step's number, as a step counter (round, like every counter in the app). */
const STEP_BADGE: Record<HealthAction["tone"], string> = {
  danger: "bg-destructive/12 text-destructive",
  warning: "bg-muted text-foreground",
};

/** The outline icon's color: red only for what is broken, the muted text color otherwise. */
const QUEUE_ICON_COLOR: Record<AttentionTone, string> = {
  danger: "text-destructive",
  info: "text-muted-foreground",
  review: "text-muted-foreground",
};

const QUEUE_ICONS = {
  overdue: AlarmIcon,
  rising_subject: GraphUpIcon,
  needs_support: HelpIcon,
  unassigned: InboxIcon,
  open_ended: ListArrowDownIcon,
} as const;

export interface NextStepsHandlers {
  onSelectMetric: (metric: HealthMetricKey) => void;
  onShowHours: () => void;
}

function RowText({ title, detail }: { title: string; detail: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="line-clamp-2 text-sm font-medium">{title}</span>
      <span className="line-clamp-2 text-xs text-muted-foreground">{detail}</span>
    </span>
  );
}

function RowArrow() {
  return (
    <Icon
      icon={AltArrowRightIcon}
      className="size-4 shrink-0 text-muted-foreground"
      aria-hidden="true"
    />
  );
}

function StepBody({ step, index }: { step: HealthAction; index: number }) {
  return (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded-full text-caption font-bold tabular-nums",
          STEP_BADGE[step.tone],
        )}
      >
        {index + 1}
      </span>
      <RowText title={step.title} detail={`${step.detail} · ${step.cta}`} />
      <RowArrow />
    </>
  );
}

/** A step opens the queue, a person's sheet, the hours chart or a target's detail. */
function StepRow({
  step,
  index,
  handlers,
}: {
  step: HealthAction;
  index: number;
  handlers: NextStepsHandlers;
}): ReactNode {
  const body = <StepBody step={step} index={index} />;
  const { target } = step;
  if (target.kind === "queue") {
    return (
      <Link to="/admin/chamados" search={target.search} className={ROW}>
        {body}
      </Link>
    );
  }
  if (target.kind === "person") {
    return (
      <Link
        from="/admin/chamados/metricas"
        to="/admin/chamados/metricas"
        search={(previous) => ({ ...previous, pessoa: target.agentId })}
        className={ROW}
      >
        {body}
      </Link>
    );
  }
  const onClick =
    target.kind === "hours" ? handlers.onShowHours : () => handlers.onSelectMetric(target.metric);
  return (
    <button type="button" onClick={onClick} className={ROW}>
      {body}
    </button>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="section-eyebrow text-[0.6875rem]">{label}</p>
      <ul className="-mx-2">{children}</ul>
    </div>
  );
}

function QueueRows({
  report,
  items,
}: {
  report: SupportPerformanceReport;
  items: SupportPerformanceReport["attention"];
}) {
  return items.slice(0, QUEUE_ROWS).map((item) => {
    const copy = attentionCopy(item, { period: report.period, origin: report.origin });
    return (
      <li key={copy.key}>
        <Link to={copy.link.to} search={copy.link.search} className={ROW}>
          <span className="grid w-6 shrink-0 place-items-center">
            <Icon
              icon={QUEUE_ICONS[item.kind]}
              aria-hidden="true"
              className={cn("size-4.5", QUEUE_ICON_COLOR[copy.tone])}
            />
          </span>
          <RowText title={copy.title} detail={copy.description} />
          <RowArrow />
        </Link>
      </li>
    );
  });
}

function AllClear() {
  return (
    <div className="flex flex-col items-center gap-3 py-8 text-center">
      <Icon
        icon={ChecklistDoneIcon}
        weight="light"
        aria-hidden="true"
        className="size-9 text-muted-foreground"
      />
      <p className="max-w-60 text-sm text-muted-foreground">
        <span className="block text-subhead font-medium text-foreground">Tudo em dia</span>
        Metas em dia e nada atrasado, sem responsável ou fora do comum.
      </p>
    </div>
  );
}

/** The one list of what needs the coordination now: target steps first, then the queue. */
export function NextStepsCard({
  report,
  handlers,
}: {
  report: SupportPerformanceReport;
  handlers: NextStepsHandlers;
}) {
  const steps = healthActions(report);
  const queue = remainingQueueItems(report.attention, steps);
  const total = steps.length + queue.length;
  return (
    <AdminPanel title="Precisa de você" label="Precisa de você" count={total}>
      {total === 0 ? <AllClear /> : null}
      <div className="space-y-5">
        {steps.length === 0 ? null : (
          <Group label="Para voltar à meta">
            {steps.map((step, index) => (
              <li key={step.key}>
                <StepRow step={step} index={index} handlers={handlers} />
              </li>
            ))}
          </Group>
        )}
        {queue.length === 0 ? null : (
          <Group label="Na fila agora">
            <QueueRows report={report} items={queue} />
          </Group>
        )}
        {queue.length > QUEUE_ROWS ? (
          <Link
            to="/admin/chamados"
            className={buttonVariants({ variant: "secondary", className: "w-full" })}
          >
            Ver tudo na fila
          </Link>
        ) : null}
      </div>
    </AdminPanel>
  );
}
