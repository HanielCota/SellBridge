import { describe, expect, it } from "vitest";
import {
  followPage,
  initialSubmenuDisclosure,
  isSubmenuOpen,
  toggleSubmenu,
  type SubmenuDisclosure,
} from "./submenu-disclosure";

/** Visits pages in order, as the submenu would see them render by render. */
function visit(state: SubmenuDisclosure, pagesOpen: readonly boolean[]): SubmenuDisclosure {
  return pagesOpen.reduce(followPage, state);
}

describe("submenu disclosure", () => {
  it("follows the item's page when nothing was chosen", () => {
    const state = initialSubmenuDisclosure(false);
    expect(isSubmenuOpen(state, false)).toBe(false);
    expect(isSubmenuOpen(state, true)).toBe(true);
  });

  it("holds the chevron's choice while the page stays the same", () => {
    const closed = toggleSubmenu(initialSubmenuDisclosure(true), true);
    expect(isSubmenuOpen(closed, true)).toBe(false);
  });

  it("opens again on a later visit after being closed on the item's page", () => {
    const closedOnPage = toggleSubmenu(initialSubmenuDisclosure(true), true);
    const leftAndBack = visit(closedOnPage, [false, true]);
    expect(isSubmenuOpen(leftAndBack, true)).toBe(true);
  });

  it("stays closed elsewhere after being opened from another page and visited", () => {
    const openedElsewhere = toggleSubmenu(initialSubmenuDisclosure(false), false);
    const visitedAndLeft = visit(openedElsewhere, [true, false]);
    expect(isSubmenuOpen(visitedAndLeft, false)).toBe(false);
  });
});
