import { describe, expect, it } from "vitest";
import { CHIME_GAP_IN_MS, isChimeAllowed } from "./chime-gap";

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
