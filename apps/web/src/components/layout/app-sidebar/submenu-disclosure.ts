/**
 * Whether a sidebar submenu shows its entries. It follows its item's page (open while the page is
 * open) until the chevron is used; that choice lasts until the page next opens or closes, and is
 * then dropped, so an old choice never comes back on a later visit.
 */
export interface SubmenuDisclosure {
  /** The chevron's choice, or null to follow the page. */
  readonly chosenOpen: boolean | null;
  /** Whether the item's page was open when this state was last brought up to date. */
  readonly pageWasOpen: boolean;
}

export function initialSubmenuDisclosure(pageOpen: boolean): SubmenuDisclosure {
  return { chosenOpen: null, pageWasOpen: pageOpen };
}

/** Drops the choice once the item's page opens or closes; the same state when nothing changed. */
export function followPage(state: SubmenuDisclosure, pageOpen: boolean): SubmenuDisclosure {
  if (state.pageWasOpen === pageOpen) return state;
  return initialSubmenuDisclosure(pageOpen);
}

export function isSubmenuOpen(state: SubmenuDisclosure, pageOpen: boolean): boolean {
  return followPage(state, pageOpen).chosenOpen ?? pageOpen;
}

/** The chevron: flips what shows now and holds it while the page stays as it is. */
export function toggleSubmenu(state: SubmenuDisclosure, pageOpen: boolean): SubmenuDisclosure {
  return { chosenOpen: !isSubmenuOpen(state, pageOpen), pageWasOpen: pageOpen };
}
