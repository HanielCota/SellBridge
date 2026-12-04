import { Link, type LinkProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AltArrowLeftIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { cn } from "@/lib/utils";

export interface AdminBack {
  /** A list page; detail pages go back to their list. */
  to: NonNullable<LinkProps["to"]>;
  /** The list's title ("Clientes", "Chamados"). */
  label: string;
  /** The list's view to return to, when it lives in the search ("?secao=equipe"). */
  search?: LinkProps["search"];
}

interface AdminPageProps {
  title: ReactNode;
  /** One short line: what the page is for. */
  description?: ReactNode;
  /** Only when the page has no control row of its own (details, settings). */
  actions?: ReactNode;
  /** Detail pages: the way back to their list, above the title. */
  back?: AdminBack;
  /** Sub-views of the page (`AdminTabs`), as the tab bar that closes the page head. */
  tabs?: ReactNode;
  children: ReactNode;
  className?: string;
}

function BackToList({ back }: { back: AdminBack }) {
  return (
    <Link
      to={back.to}
      {...(back.search === undefined ? {} : { search: back.search })}
      className="inline-flex w-fit items-center gap-1 rounded-md text-footnote font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Icon icon={AltArrowLeftIcon} aria-hidden="true" className="size-3.5" weight="bold" />
      {back.label}
    </Link>
  );
}

/**
 * Every team page: a page head (the way back on detail pages, the title, one line of purpose,
 * the actions only without a control row, and the views as a tab bar), then the content. The
 * menu group is not repeated above the title: the breadcrumb in the top bar already says it.
 */
export function AdminPage({
  title,
  description,
  actions,
  back,
  tabs,
  children,
  className,
}: AdminPageProps) {
  return (
    <div className={cn("admin-page", className)}>
      <div className="admin-page-head motion-rise">
        <header className="admin-page-header">
          <div className="min-w-0 space-y-2">
            {back === undefined ? null : <BackToList back={back} />}
            <h1 className="admin-title">{title}</h1>
            {description === undefined ? null : <p className="admin-lede">{description}</p>}
          </div>
          {actions === undefined ? null : (
            <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{actions}</div>
          )}
        </header>
        {tabs}
      </div>
      {/* The page's blocks rise one after another, under the head. */}
      <div className="admin-page-body motion-stack">{children}</div>
    </div>
  );
}
