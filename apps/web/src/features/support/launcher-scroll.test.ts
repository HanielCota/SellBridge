import { describe, expect, it } from "vitest";
import { nextLauncherScroll } from "./launcher-scroll";

describe("nextLauncherScroll", () => {
  it("tucks the button away while scrolling down the page", () => {
    expect(nextLauncherScroll({ anchorInPx: 300, tuckedAway: false }, 360).tuckedAway).toBe(true);
  });

  it("brings the button back when scrolling up", () => {
    expect(nextLauncherScroll({ anchorInPx: 600, tuckedAway: true }, 540).tuckedAway).toBe(false);
  });

  it("always shows the button near the top", () => {
    expect(nextLauncherScroll({ anchorInPx: 200, tuckedAway: true }, 20).tuckedAway).toBe(false);
  });

  it("keeps the button as it is on a tiny scroll", () => {
    const state = { anchorInPx: 400, tuckedAway: true };

    expect(nextLauncherScroll(state, 404)).toBe(state);
  });

  it("adds up a smooth scroll made of tiny steps", () => {
    let state = { anchorInPx: 600, tuckedAway: true };

    for (const scroll of [597, 594, 591, 588]) state = nextLauncherScroll(state, scroll);

    expect(state.tuckedAway).toBe(false);
  });
});
