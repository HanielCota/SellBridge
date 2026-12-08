import type { ProfileKind } from "@sellbridge/shared/profile-kind";
import { ACCOUNT_NAV_ITEMS, activeNavItemTo, type NavItem } from "@/features/navigation/nav-items";
import type { ProfileSection } from "@/features/navigation/profile-sections";

/** The menu's items: in admin mode, one profile at a time and then the team's. */
export interface AppNavigation {
  profileItems: readonly NavItem[];
  /** Admin mode only: every profile the admin can open, each one a tab of the menu's switch. */
  profileSections: readonly ProfileSection[];
  teamItems: readonly NavItem[];
  /** A team member with no profile: no support chat, plan or brand in the foot. */
  teamOnly: boolean;
}

/** The foot's items: a team member with no profile has none, their profile is in the card. */
function accountItemsOf(navigation: AppNavigation, kind: ProfileKind): readonly NavItem[] {
  return navigation.teamOnly ? [] : ACCOUNT_NAV_ITEMS[kind];
}

/** What both lists show, worked out once per menu so they always light the same item. */
export interface ShownMenu {
  /** The profile whose items show; differs from the tab's own while an admin peeks at the other. */
  kind: ProfileKind;
  items: readonly NavItem[];
  /** The profile its links open (`?perfil=`); null keeps the tab's own. */
  slug: string | null;
  activeTo: NavItem["to"] | null;
}

/**
 * The shown profile's items and the one item to light across the whole menu (the longest
 * matching route wins), for the work list and the foot alike.
 */
export function shownMenu(
  navigation: AppNavigation,
  kind: ProfileKind,
  pathname: string,
): ShownMenu {
  const section = navigation.profileSections.find((candidate) => candidate.kind === kind);
  const items = section?.items ?? navigation.profileItems;
  const slug = section?.slug ?? null;
  // Items of a profile peeked at belong to another tab, so none of them is the page open here.
  const profileItems = slug === null ? [...items, ...accountItemsOf(navigation, kind)] : [];
  const activeTo = activeNavItemTo([...profileItems, ...navigation.teamItems], pathname);
  return { kind, items, slug, activeTo };
}
