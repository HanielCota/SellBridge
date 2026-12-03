import { describe, expect, it } from "vitest";
import { CHIME_GAP_IN_MS, chimeOnce, isChimeAllowed } from "./chime-gap";

function chimeSpy(overrides: { soundOn?: boolean; audioReady?: boolean; claimed?: boolean }) {
  const calls = { claim: 0, play: 0 };
  const played = chimeOnce({
    soundOn: overrides.soundOn ?? true,
    audioReady: overrides.audioReady ?? true,
    claim: () => {
      calls.claim += 1;
      return overrides.claimed ?? true;
    },
    play: () => {
      calls.play += 1;
    },
  });
  return { played, calls };
}

describe("chimeOnce", () => {
  it("does not claim the chime in a tab whose audio is still locked", () => {
    const { played, calls } = chimeSpy({ audioReady: false });

    expect(played).toBe(false);
    expect(calls).toEqual({ claim: 0, play: 0 });
  });

  it("does not claim the chime with the sound off", () => {
    expect(chimeSpy({ soundOn: false }).calls).toEqual({ claim: 0, play: 0 });
  });

  it("stays quiet when another tab chimed lately", () => {
    expect(chimeSpy({ claimed: false }).calls).toEqual({ claim: 1, play: 0 });
  });

  it("plays when this tab can sound and claims the chime", () => {
    const { played, calls } = chimeSpy({});

    expect(played).toBe(true);
    expect(calls).toEqual({ claim: 1, play: 1 });
  });
});

const NOW = Date.parse("2026-12-02T15:00:00Z");

describe("isChimeAllowed", () => {
  it("chimes when no tab has chimed yet", () => {
    expect(isChimeAllowed(NOW, null)).toBe(true);
  });

  it("stays quiet inside the gap after a chime", () => {
    expect(isChimeAllowed(NOW, NOW - 60_000)).toBe(false);
    expect(isChimeAllowed(NOW, NOW - CHIME_GAP_IN_MS + 1)).toBe(false);
  });

  it("chimes again once the gap is over", () => {
    expect(isChimeAllowed(NOW, NOW - CHIME_GAP_IN_MS)).toBe(true);
  });

  it("chimes when the last chime looks like it is in the future", () => {
    expect(isChimeAllowed(NOW, NOW + 60_000)).toBe(true);
  });
});
