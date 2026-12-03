import { Link } from "@tanstack/react-router";
import type { MouseEvent } from "react";
import { SettingsIcon } from "@/components/icons/solar";
import { BrandIcon } from "@/components/brand/brand-logo";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Icon, type IconData } from "@/components/icons/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { teamModeActiveTag } from "@/features/auth/team-mode";
import { UserAvatar } from "../user-avatar";
import { chooseOnPlainClick } from "../nav-tab-parts";
import { UserMenu, type UserMenuPlacement } from "../user-menu";
import type { RailFootPage, SidebarAccount, SidebarArea } from "./sidebar-areas";

/** Closes the phone sheet on a plain click only: a click that opens a new tab leaves it open. */
function closeOnPlainClick(onNavigate: (() => void) | undefined) {
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (onNavigate !== undefined) chooseOnPlainClick(event, onNavigate);
  };
}

/** The account menu opens beside the rail, lined up with its foot. */
const ACCOUNT_PLACEMENT: UserMenuPlacement = { side: "right", align: "end", width: "fixed" };

function AreaLink({
  area,
  open,
  onNavigate,
}: {
  area: SidebarArea;
  open: boolean;
  onNavigate: (() => void) | undefined;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          to={area.home}
          {...(area.slug === null ? {} : { search: { perfil: area.slug } })}
          aria-label={area.label}
          // On the area's home the router marks the link "page"; elsewhere in it, "true".
          aria-current={open ? "true" : undefined}
          data-open={open ? "" : undefined}
          className="rail-area"
          onClick={closeOnPlainClick(onNavigate)}
        >
          <Icon icon={area.icon} aria-hidden="true" />
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={10}>
        {area.label}
      </TooltipContent>
    </Tooltip>
  );
}

/** A page of the account (not of an area) at the rail's foot: an icon with its name as tooltip. */
function RailFootLink({
  to,
  label,
  icon,
  open,
  onNavigate,
}: {
  to: RailFootPage;
  label: string;
  icon: IconData;
  /** Lit on its own page and the pages under it, unless a menu item owns the address. */
  open: boolean;
  onNavigate: (() => void) | undefined;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          to={to}
          // The router lights the link on what it matches; this keeps that to `open`.
          activeOptions={{ exact: !open, includeSearch: false }}
          // The router still marks its own address "page"; only `open` lights it, so a menu
          // item that owns the address (the supplier's Mensagens on /suporte) stays the lit one.
          data-open={open ? "" : undefined}
          aria-label={label}
          className="rail-area rail-settings"
          onClick={closeOnPlainClick(onNavigate)}
        >
          <Icon icon={icon} aria-hidden="true" />
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={10}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

/** The signed-in person's photo (or initials) at the rail's foot; it opens the account menu. */
function RailAccount({ account }: { account: SidebarAccount }) {
  const { user, adminMode, profileKind } = account;
  return (
    <UserMenu
      user={user}
      adminMode={adminMode}
      profileKind={profileKind}
      placement={ACCOUNT_PLACEMENT}
      className="rail-account"
    >
      <UserAvatar name={user.name} image={user.image} className="rail-account-photo" />
      <span className="sr-only">
        {user.name}, <bdi dir="ltr">{user.email}</bdi>
        {adminMode ? `, ${teamModeActiveTag(user.role)}` : null}
      </span>
    </UserMenu>
  );
}

/**
 * The narrow column at the sidebar's edge: the SellBridge mark, one button per area the account
 * works in (its profiles, the team's pages) and, at the foot, support, the settings and the person.
 */
export function AreaRail({
  account,
  areas,
  current,
  footPage,
  onNavigate,
}: {
  account: SidebarAccount;
  areas: readonly SidebarArea[];
  current: SidebarArea | undefined;
  /** A foot page open now takes the light from the area, so one rail button is lit. */
  footPage: RailFootPage | null;
  onNavigate?: (() => void) | undefined;
}) {
  return (
    <div className="area-rail">
      <span className="rail-mark" aria-hidden="true">
        <BrandIcon className="size-8" />
      </span>
      <nav aria-label="Áreas" className="rail-areas">
        {areas.map((area) => (
          <AreaLink
            key={area.key}
            area={area}
            open={footPage === null && area.key === current?.key}
            onNavigate={onNavigate}
          />
        ))}
      </nav>
      <div className="rail-foot">
        {/* Opening a ticket is one click from any page; team-only accounts answer tickets instead. */}
        {account.state.navigation.teamOnly ? null : (
          <RailFootLink
            to="/suporte"
            label="Suporte"
            icon={ACTION_ICONS.support.icon}
            open={footPage === "/suporte"}
            onNavigate={onNavigate}
          />
        )}
        <RailFootLink
          to="/configuracoes"
          label="Configurações"
          icon={SettingsIcon}
          open={footPage === "/configuracoes"}
          onNavigate={onNavigate}
        />
        <RailAccount account={account} />
      </div>
    </div>
  );
}
