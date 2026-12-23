import { describe, expect, it } from "vitest";
import { hasOnlyColorsOf } from "./color-words.ts";

describe("hasOnlyColorsOf", () => {
  it.each([
    ["Tênis casual preto", "Tênis casual black"],
    ["Bolsas brancas", "Bolsa white"],
    ["Relógio dourado", "Relógio gold"],
  ])("accepts %j as the translation of %j", (text, source) => {
    expect(hasOnlyColorsOf(text, source)).toBe(true);
  });

  it("refuses a translation to another colour", () => {
    expect(hasOnlyColorsOf("Tênis casual azul", "Tênis casual black")).toBe(false);
  });
});
