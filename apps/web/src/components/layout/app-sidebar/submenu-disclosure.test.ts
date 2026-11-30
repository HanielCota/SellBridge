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
  it("opens when the item's page opens", () => {
    const state = initialSubmenuDisclosure(false);
    expect(isSubmenuOpen(state, false)).toBe(false);
    expect(isSubmenuOpen(state, true)).toBe(true);
  });

  it("stays open after leaving the item's page", () => {
    const visitedAndLeft = visit(initialSubmenuDisclosure(true), [false]);
    expect(isSubmenuOpen(visitedAndLeft, false)).toBe(true);
  });

  it("holds the chevron's choice while the page stays the same", () => {
    const closed = toggleSubmenu(initialSubmenuDisclosure(true), true);
    expect(isSubmenuOpen(closed, true)).toBe(false);
  });

  it("stays closed on other pages after the chevron closed it", () => {
    const closedOnPage = toggleSubmenu(initialSubmenuDisclosure(true), true);
    const left = visit(closedOnPage, [false]);
    expect(isSubmenuOpen(left, false)).toBe(false);
  });

  it("opens again on a later visit after being closed", () => {
    const closedOnPage = toggleSubmenu(initialSubmenuDisclosure(true), true);
    const leftAndBack = visit(closedOnPage, [false, true]);
    expect(isSubmenuOpen(leftAndBack, true)).toBe(true);
  });

  it("stays open elsewhere after being opened from another page and visited", () => {
    const openedElsewhere = toggleSubmenu(initialSubmenuDisclosure(false), false);
    const visitedAndLeft = visit(openedElsewhere, [true, false]);
    expect(isSubmenuOpen(visitedAndLeft, false)).toBe(true);
  });
});
