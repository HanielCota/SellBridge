import type { ProfileKind } from "@sellbridge/shared/profile-kind";
import { isStaffRole } from "@sellbridge/shared/staff-access";
import { Buildings2Icon, CaseIcon, ShieldCheckIcon } from "@/components/icons/solar";
import type { IconData } from "@/components/icons/icon";
import type { SessionUser } from "@/features/auth/session.functions";
import { teamEntryPage } from "@/features/auth/team-entry-page";
import { activeNavItemTo, type NavItem } from "@/features/navigation/nav-items";
import { PROFILE_LABELS } from "@/features/navigation/profile-sections";
import { staffMenuSections } from "@/features/navigation/staff-menu";
import { shownMenu } from "../nav-list";
import { businessItems, groupTeamItems } from "../sidebar-items";
import type { AppNavigationState } from "../use-app-navigation";

export interface SidebarAccount {
  user: SessionUser;
  adminMode: boolean;
  profileKind: ProfileKind;
  state: AppNavigationState;
}

export type AreaKey = ProfileKind | "team";

/** A place the account works in: one of its profiles, or the team's pages. */
export interface SidebarArea {
  key: AreaKey;
  label: string;
  icon: IconData;
  /** Picking the area goes to its home page. */
  home: NavItem["to"];
  /** The profile its pages open (`?perfil=`); null keeps the tab's own. */
  slug: string | null;
}

/** The open area's pages, which one is lit, and the profile their links carry. */
export interface SidebarMenu {
  areas: SidebarArea[];
  current: SidebarArea | undefined;
  items: NavItem[];
  activeTo: NavItem["to"] | null;
  profileSlug: string | null;
  /** The rail-foot page open now, if any: then it is lit instead of the area. */
  footPage: RailFootPage | null;
}

export type RailFootPage = "/configuracoes" | "/suporte";

const RAIL_FOOT_PAGES: readonly RailFootPage[] = ["/configuracoes", "/suporte"];

/**
 * The rail-foot page the address is on (its own route or one under it), unless another menu item
 * owns the address, as the supplier's "/suporte/revendedores" does. `activeTo` may be the foot
 * page itself: support is still an account item, only kept out of the list.
 */
export function openRailFootPage(
  pathname: string,
  activeTo: NavItem["to"] | null,
): RailFootPage | null {
  const ownedByMenu = activeTo !== null && !RAIL_FOOT_PAGES.some((page) => page === activeTo);
  if (ownedByMenu) return null;
  const page = RAIL_FOOT_PAGES.find(
    (candidate) => pathname === candidate || pathname.startsWith(`${candidate}/`),
  );
  return page ?? null;
}

const AREA_ICONS: Readonly<Record<AreaKey, IconData>> = {
  // Not the shop: that glyph is the "Lojas" item inside this area.
  seller: CaseIcon,
  supplier: Buildings2Icon,
  team: ShieldCheckIcon,
};

const PROFILE_HOMES: Readonly<Record<ProfileKind, NavItem["to"]>> = {
  seller: "/dashboard",
  supplier: "/fornecedor/painel",
};

/** Which parts show: the team's split comes from `staffMenuSections`, a customer has one. */
function visibleParts(account: SidebarAccount): { business: boolean; team: boolean } {
  if (!isStaffRole(account.user.role)) return { business: true, team: false };
  return staffMenuSections({
    teamOnly: account.state.navigation.teamOnly,
    adminMode: account.adminMode,
    teamItemCount: account.state.navigation.teamItems.length,
  });
}

function profileAreas(account: SidebarAccount): SidebarArea[] {
  const sections = account.state.navigation.profileSections;
  const kinds =
    sections.length > 1
      ? sections.map((section) => ({ kind: section.kind, slug: section.slug }))
      : [{ kind: account.profileKind, slug: null }];
  return kinds.map(({ kind, slug }) => ({
    key: kind,
    label: PROFILE_LABELS[kind],
    icon: AREA_ICONS[kind],
    home: PROFILE_HOMES[kind],
    slug,
  }));
}

function teamArea(role: string): SidebarArea {
  return {
    key: "team",
    label: "Administração",
    icon: AREA_ICONS.team,
    home: teamEntryPage(role),
    slug: null,
  };
}

/**
 * One area at a time: the team's pages on their own routes, otherwise the tab's profile. The list
 * of areas feeds the switch in the account menu.
 */
export function sidebarMenu(account: SidebarAccount): SidebarMenu {
  const { state, profileKind } = account;
  const parts = visibleParts(account);
  const teamItems = parts.team ? groupTeamItems(state.navigation.teamItems) : [];
  const teamActiveTo = activeNavItemTo(teamItems, state.pathname);
  const profiles = parts.business ? profileAreas(account) : [];
  const areas = teamItems.length > 0 ? [...profiles, teamArea(account.user.role)] : profiles;
  const showsTeam = teamActiveTo !== null || !parts.business;
  const current = areas.find((area) => area.key === (showsTeam ? "team" : profileKind));
  if (showsTeam) {
    return {
      areas,
      current,
      items: teamItems,
      activeTo: teamActiveTo,
      profileSlug: null,
      footPage: openRailFootPage(state.pathname, teamActiveTo),
    };
  }
  const shown = shownMenu(state.navigation, profileKind, state.pathname);
  return {
    areas,
    current,
    items: businessItems(profileKind, shown.items),
    activeTo: shown.activeTo,
    profileSlug: shown.slug,
    footPage: openRailFootPage(state.pathname, shown.activeTo),
  };
}
