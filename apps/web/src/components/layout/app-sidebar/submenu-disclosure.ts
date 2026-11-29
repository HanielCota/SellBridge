/**
 * Whether a sidebar submenu shows its entries. Opening the item's page opens it; after that it
 * stays as the reseller left it, open or closed, while they visit other pages, until the chevron
 * or the next visit to the item's page changes it.
 */
export interface SubmenuDisclosure {
  readonly open: boolean;
  /** Whether the item's page was open when this state was last brought up to date. */
  readonly pageWasOpen: boolean;
}

export function initialSubmenuDisclosure(pageOpen: boolean): SubmenuDisclosure {
  return { open: pageOpen, pageWasOpen: pageOpen };
}

/** Opens the submenu when its page opens; leaving the page keeps it as it was. */
export function followPage(state: SubmenuDisclosure, pageOpen: boolean): SubmenuDisclosure {
  if (state.pageWasOpen === pageOpen) return state;
  return { open: pageOpen || state.open, pageWasOpen: pageOpen };
}

export function isSubmenuOpen(state: SubmenuDisclosure, pageOpen: boolean): boolean {
  return followPage(state, pageOpen).open;
}

/** The chevron: flips what shows now, and the choice holds on the pages that follow. */
export function toggleSubmenu(state: SubmenuDisclosure, pageOpen: boolean): SubmenuDisclosure {
  return { open: !isSubmenuOpen(state, pageOpen), pageWasOpen: pageOpen };
}
