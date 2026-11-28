import { Icon } from "@/components/icons/icon";
import { buttonVariants } from "@/components/ui/button";
import { Link, type LinkProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { AdminPanel } from "@/components/admin-console";

/** Every overview card stops at this many rows; a button below opens the full list. */
export const CARD_ROWS = 7;
const SeeAllIcon = ACTION_ICONS.seeAll.icon;
export interface MoreLink {
  label: string;
  to: NonNullable<LinkProps["to"]>;
  search?: LinkProps["search"];
}

/** The button under a capped list, leading to the area that shows every row. */
function MoreButton({ more }: { more: MoreLink }) {
  return (
    <div className="mt-auto pt-4">
      <Link
        to={more.to}
        {...(more.search === undefined ? {} : { search: more.search })}
        className={buttonVariants({ variant: "secondary", className: "w-full" })}
      >
        {more.label}
        <Icon icon={SeeAllIcon} className="size-3.5" weight="bold" aria-hidden="true" />
      </Link>
    </div>
  );
}

/** A panel of the overview: its title, up to seven rows, then "Ver …" at the bottom. */
export function OverviewCard({
  title,
  more,
  children,
}: {
  title: string;
  more: MoreLink | null;
  children: ReactNode;
}) {
  return (
    <AdminPanel
      title={title}
      label={title}
      className="flex h-full flex-col [&>div:last-child]:flex-1"
    >
      <div className="flex h-full flex-col">
        {children}
        {more === null ? null : <MoreButton more={more} />}
      </div>
    </AdminPanel>
  );
}
