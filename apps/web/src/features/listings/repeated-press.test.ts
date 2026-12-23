import { describe, expect, it } from "vitest";
import { isRepeatedPress } from "./repeated-press";

describe("isRepeatedPress", () => {
  it("ignores the second tap of a double tap on an iPhone, which counts each tap as one click", () => {
    const second = { clickCount: 1, pointerType: "touch", pressedAt: 1_200 };

    expect(isRepeatedPress(1_000, second)).toBe(true);
  });

  it("takes a tap that comes after she read the next step", () => {
    const later = { clickCount: 1, pointerType: "touch", pressedAt: 1_900 };

    expect(isRepeatedPress(1_000, later)).toBe(false);
  });

  it("ignores the second click of a mouse double click", () => {
    const second = { clickCount: 2, pointerType: "mouse", pressedAt: 1_200 };

    expect(isRepeatedPress(1_000, second)).toBe(true);
  });

  it("takes the first press", () => {
    const first = { clickCount: 1, pointerType: "touch", pressedAt: 100 };

    expect(isRepeatedPress(null, first)).toBe(false);
  });
});
