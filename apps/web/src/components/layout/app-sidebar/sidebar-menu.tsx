import { AltArrowDownIcon, DocumentTextIcon } from "@/components/icons/solar";
import { Link, useRouterState } from "@tanstack/react-router";
import { useId, useState, type MouseEvent } from "react";
import { Icon } from "@/components/icons/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { BADGE_DESCRIPTIONS, navGroups, type NavItem } from "@/features/navigation/nav-items";
import { chooseOnPlainClick, countTagClassName, navTabAction } from "../nav-tab-parts";
import type { BadgeCounts } from "../nav-tab";
import { isSubItemActive, SUBMENUS, type SubItem } from "../sidebar-items";
import type { SidebarMenu } from "./sidebar-areas";
import {
  followPage,
  initialSubmenuDisclosure,
  isSubmenuOpen,
  toggleSubmenu,
} from "./submenu-disclosure";

interface ItemContext {
  counts: BadgeCounts;
  activeTo: NavItem["to"] | null;
  profileSlug: string | null;
  onNavigate: (() => void) | undefined;
  location: { pathname: string; search: ReadonlyMap<string, string> };
}

/** A waiting count: a number at the end of the row, read out with what it counts. */
function ItemCount({ item, count }: { item: NavItem; count: number }) {
  if (item.badge === undefined || count <= 0) return null;
  const isError = item.badge === "failedListings";
  return (
    <>
      <span aria-hidden="true" className={`menu-item-count ${countTagClassName({ isError })}`}>
        {count}
      </span>
      <span className="sr-only">, {BADGE_DESCRIPTIONS[item.badge](count)}</span>
    </>
  );
}

/**
 * A plain click on a submenu's head while its page is open folds or unfolds the submenu, as the
 * chevron does, instead of reloading the page (which also dropped the view picked below it).
 * Anything else follows the link and, in the phone sheet, closes it.
 */
function menuItemClick(
  onNavigate: (() => void) | undefined,
  toggleSection: (() => void) | undefined,
) {
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (toggleSection !== undefined) {
      chooseOnPlainClick(event, () => {
        event.preventDefault();
        toggleSection();
      });
      if (event.defaultPrevented) return;
    }
    if (onNavigate !== undefined) chooseOnPlainClick(event, onNavigate);
  };
}

function MenuItem({
  item,
  context,
  section,
}: {
  item: NavItem;
  context: ItemContext;
  /**
   * Given for a submenu's head, lit as the open section ("true") while the page itself is one of
   * its entries. While one of those entries is open, a click folds or unfolds the submenu; on a
   * page under the item that no entry names (a customer's file), it goes back to the item's page.
   */
  section?: { toggle: () => void; onEntry: boolean } | undefined;
}) {
  const { activeTo, profileSlug, onNavigate } = context;
  const active = activeTo === item.to;
  const current = section === undefined ? "page" : "true";
  const action = navTabAction(item.to);
  const count = item.badge === undefined ? 0 : context.counts[item.badge];
  // The tooltip says what the page is for.
  const tooltip = action?.hint;
  return (
    <Tooltip open={tooltip === undefined ? false : undefined}>
      <TooltipTrigger asChild>
        <Link
          to={item.to}
          {...(profileSlug === null ? {} : { search: { perfil: profileSlug } })}
          // The router writes aria-current="page" on any link it finds active, over ours. A submenu's
          // head must only match its exact address, so the entry below stays the one page.
          activeOptions={
            section === undefined
              ? { exact: !active || item.exact === true, includeSearch: profileSlug !== null }
              : { exact: true, includeSearch: true }
          }
          aria-current={active ? current : undefined}
          className="menu-item"
          onClick={menuItemClick(
            onNavigate,
            section?.onEntry === true ? section.toggle : undefined,
          )}
        >
          <Icon
            icon={action?.icon ?? DocumentTextIcon}
            aria-hidden="true"
            className="menu-item-icon"
          />
          <span className="menu-item-label">{item.label}</span>
          <ItemCount item={item} count={count} />
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={10}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  );
}

function SubmenuLink({
  entry,
  siblings,
  context,
}: {
  entry: SubItem;
  siblings: readonly SubItem[];
  context: ItemContext;
}) {
  const { profileSlug, onNavigate, location } = context;
  const active = isSubItemActive(entry, siblings, location);
  return (
    <Link
      to={entry.to}
      search={{ ...(profileSlug === null ? {} : { perfil: profileSlug }), ...entry.search }}
      // The router lights the link too: a view must match its `?view=`, a route its exact path.
      activeOptions={
        entry.search === undefined
          ? { exact: true, includeSearch: false }
          : { exact: false, includeSearch: true }
      }
      aria-current={active ? "page" : undefined}
      className="menu-subitem"
      onClick={(event) => {
        if (onNavigate !== undefined) chooseOnPlainClick(event, onNavigate);
      }}
    >
      {entry.label}
    </Link>
  );
}

/** Open or closed: opens with the item's page and keeps its state on the pages that follow. */
function useSubmenuDisclosure(pageOpen: boolean): { open: boolean; toggle: () => void } {
  const [state, setState] = useState(() => initialSubmenuDisclosure(pageOpen));
  const current = followPage(state, pageOpen);
  // Dropping a stale choice during render, as React allows for state derived from props.
  if (current !== state) setState(current);
  return {
    open: isSubmenuOpen(current, pageOpen),
    toggle: () => setState(toggleSubmenu(current, pageOpen)),
  };
}

/**
 * An item with pages of its own under it (they used to be tabs inside the screen). They open with
 * the item's page and stay open on other pages until closed; the chevron, or the item itself while its page is open, opens or
 * closes them without leaving the page.
 */
function SubmenuItem({
  item,
  entries,
  context,
}: {
  item: NavItem;
  entries: readonly SubItem[];
  context: ItemContext;
}) {
  const active = context.activeTo === item.to;
  const { open, toggle } = useSubmenuDisclosure(active);
  const onEntry = entries.some((entry) => isSubItemActive(entry, entries, context.location));
  const listId = useId();
  return (
    <div className="menu-submenu">
      <div className="menu-submenu-head">
        <MenuItem item={item} context={context} section={{ toggle, onEntry }} />
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={`${open ? "Fechar" : "Abrir"} ${item.label}`}
          className="menu-submenu-toggle"
          onClick={toggle}
        >
          <Icon icon={AltArrowDownIcon} aria-hidden="true" />
        </button>
      </div>
      <ul id={listId} className="menu-sublist" hidden={!open}>
        {entries.map((entry) => (
          <li key={entry.label}>
            <SubmenuLink entry={entry} siblings={entries} context={context} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function MenuEntry({ item, context }: { item: NavItem; context: ItemContext }) {
  const entries = SUBMENUS[item.to];
  if (entries === undefined) return <MenuItem item={item} context={context} />;
  return <SubmenuItem item={item} entries={entries} context={context} />;
}

/** The address open now, as the submenus read it: the route and its search values as text. */
export function useMenuLocation(): ItemContext["location"] {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const search = useRouterState({ select: (state) => state.location.search });
  const values = new Map(
    Object.entries(search).map(([key, value]) => [key, typeof value === "string" ? value : ""]),
  );
  return { pathname, search: values };
}

/** The open area's pages, grouped under small headings ("Vendas", "Gestão"). */
export function SidebarMenuList({
  menu,
  counts,
  onNavigate,
}: {
  menu: SidebarMenu;
  counts: BadgeCounts;
  onNavigate?: (() => void) | undefined;
}) {
  const location = useMenuLocation();
  const headingPrefix = useId();
  const context: ItemContext = {
    counts,
    activeTo: menu.activeTo,
    profileSlug: menu.profileSlug,
    onNavigate,
    location,
  };
  if (menu.items.length === 0) {
    return (
      <p className="menu-empty">
        Nenhuma área liberada para a sua conta ainda. Fale com quem administra a equipe.
      </p>
    );
  }
  return (
    <section aria-label={menu.current?.label ?? "Menu"} className="menu-list">
      {navGroups(menu.items).map(({ heading, items }, index) => {
        const headingId = heading === null ? undefined : `${headingPrefix}-${index}`;
        return (
          <div
            key={items[0]?.to}
            role={headingId === undefined ? undefined : "group"}
            aria-labelledby={headingId}
            className="menu-group"
          >
            {heading === null ? null : (
              <h3 id={headingId} className="menu-group-heading">
                {heading}
              </h3>
            )}
            {items.map((item) => (
              <MenuEntry key={item.to} item={item} context={context} />
            ))}
          </div>
        );
      })}
    </section>
  );
}
