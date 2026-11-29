import { Icon, type IconData } from "@/components/icons/icon";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface EmptyStateProps {
  icon: IconData;
  title: string;
  description: string;
  action?: ReactNode;
  /** No card of its own: for an empty list inside a panel that already is the surface. */
  bare?: boolean;
}

/** A line icon, what is missing, and the one action that fixes it. */
export function EmptyState({ icon, title, description, action, bare = false }: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-3 px-6 py-16 text-center",
        !bare && "surface-card rounded-3xl bg-card",
      )}
    >
      <span data-slot="empty-state-icon" className="text-muted-foreground">
        <Icon icon={icon} className="size-8" weight="light" aria-hidden="true" />
      </span>
      <div className="max-w-sm space-y-1">
        <h2 className="section-title">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
