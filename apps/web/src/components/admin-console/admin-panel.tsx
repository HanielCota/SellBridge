import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface AdminPanelProps {
  title?: ReactNode;
  /** One short line under the title. */
  description?: ReactNode;
  /** How many items the panel holds, shown beside the title. */
  count?: number;
  /** Controls of the panel itself (a small button or menu), at the end of its header. */
  actions?: ReactNode;
  /** The body touches the panel's edges: tables and row lists bring their own padding. */
  flush?: boolean;
  /** Accessible name when there is no visible title. */
  label?: string;
  children: ReactNode;
  className?: string;
}

const count = new Intl.NumberFormat("pt-BR");

function PanelHeader({
  title,
  description,
  total,
  actions,
  divided,
}: {
  title: ReactNode | undefined;
  description: ReactNode;
  total: number | undefined;
  actions: ReactNode;
  divided: boolean;
}) {
  return (
    <div className={cn("admin-panel-header", divided && "border-b border-border")}>
      <div className="min-w-0 flex-1 space-y-0.5">
        {title === undefined ? null : (
          <h2 className="admin-panel-title">
            {title}
            {total === undefined ? null : (
              <span className="admin-count">{count.format(total)}</span>
            )}
          </h2>
        )}
        {description === undefined ? null : (
          <p className="admin-panel-description">{description}</p>
        )}
      </div>
      {actions === undefined ? null : (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

/**
 * A titled block of a team page: one surface, a header row (title, count, its own controls) and
 * the body. `flush` lets a table or row list run edge to edge under a divided header.
 */
export function AdminPanel({
  title,
  description,
  count: total,
  actions,
  flush = false,
  label,
  children,
  className,
}: AdminPanelProps) {
  const hasHeader = title !== undefined || description !== undefined || actions !== undefined;
  return (
    <section aria-label={label} className={cn("admin-panel surface-card", className)}>
      {hasHeader ? (
        <PanelHeader
          title={title}
          description={description}
          total={total}
          actions={actions}
          divided={flush}
        />
      ) : null}
      <div className={flush ? undefined : "admin-panel-body"}>{children}</div>
    </section>
  );
}
