import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface AdminFact {
  key: string;
  label: string;
  value: ReactNode;
}

/**
 * Label and value pairs (e-mail, plano, cidade…) as a definition list: the label small and
 * muted above its value. One column in a side rail, two or more in a wide panel.
 */
export function AdminFacts({
  facts,
  columns = 1,
  className,
}: {
  facts: readonly AdminFact[];
  columns?: 1 | 2 | 3;
  className?: string;
}) {
  return (
    <dl
      className={cn(
        "admin-facts",
        columns === 2 && "sm:grid-cols-2",
        columns === 3 && "sm:grid-cols-2 lg:grid-cols-3",
        className,
      )}
    >
      {facts.map((fact) => (
        <div key={fact.key} className="min-w-0">
          <dt className="admin-fact-label">{fact.label}</dt>
          <dd className="admin-fact-value">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}
