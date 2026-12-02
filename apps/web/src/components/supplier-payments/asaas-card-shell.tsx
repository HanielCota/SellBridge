import type { ReactNode } from "react";

/** The frame of the Asaas card on Recebimentos: the mark, its title and the state badge. */
export function AsaasCardShell({
  badge,
  children,
  title = "Receber com proteção (Asaas)",
}: {
  badge: ReactNode;
  children: ReactNode;
  title?: string;
}) {
  return (
    <section
      aria-labelledby="asaas-card-title"
      className="surface-card grid max-w-3xl gap-4 rounded-3xl bg-card p-5 sm:p-6"
    >
      <div className="flex items-start gap-3.5">
        <span
          aria-hidden="true"
          className="grid size-11 flex-none place-items-center rounded-2xl bg-emerald-100 text-sm font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
        >
          AS
        </span>
        <div className="grid min-w-0 gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="asaas-card-title" className="section-title">
              {title}
            </h2>
            {badge}
          </div>
        </div>
      </div>
      {children}
    </section>
  );
}
