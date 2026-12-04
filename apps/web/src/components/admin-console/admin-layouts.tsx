import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A detail page's two columns: the work on the left, the record's key facts in a rail on the
 * right that stays in view while the left scrolls. One column below `lg`, rail first, so the
 * facts are read before the work.
 */
export function AdminDetailLayout({ main, aside }: { main: ReactNode; aside: ReactNode }) {
  return (
    <div className="admin-detail">
      <aside className="admin-detail-aside">{aside}</aside>
      <div className="admin-detail-main">{main}</div>
    </div>
  );
}

/** Panels side by side that fall back to one column on narrow screens. */
export function AdminGrid({
  children,
  columns = 2,
  className,
}: {
  children: ReactNode;
  columns?: 2 | 3;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "motion-grid grid gap-4",
        columns === 2 ? "lg:grid-cols-2" : "md:grid-cols-2 xl:grid-cols-3",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** A row list inside a flush panel: hairlines between rows, none above the first. */
export function AdminRows({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul aria-label={label} className="admin-rows motion-list">
      {children}
    </ul>
  );
}

/** A settings page's topics, one `AdminSection` each, split by hairlines. */
export function AdminSections({ children }: { children: ReactNode }) {
  return <div className="admin-sections">{children}</div>;
}

/**
 * One settings topic: its title and one line on the left (on wide screens), its panels stacked
 * on the right, so a long settings page scans by topic instead of as a wall of cards.
 */
export function AdminSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="admin-section">
      <div className="admin-section-intro">
        <h2 className="admin-section-title">{title}</h2>
        {description === undefined ? null : (
          <p className="admin-section-description">{description}</p>
        )}
      </div>
      <div className="admin-section-content">{children}</div>
    </section>
  );
}
