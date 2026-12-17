import { describe, expect, it } from "vitest";
import { adIdOf, matchAdVariant, variationOf } from "./ad-variant-match.ts";

const VARIANTS = [
  { id: "black-p", color: "Preto", size: "P" },
  { id: "black-m", color: "Preto", size: "M" },
  { id: "black-g", color: "Preto", size: "G" },
  { id: "black-gg", color: "Preto", size: "GG" },
  { id: "navy-m", color: "Azul Marinho", size: "M" },
];

describe("adIdOf", () => {
  it("takes the ad id from a per-size sold id", () => {
    expect(adIdOf("2233:991")).toBe("2233");
  });

  it("returns null for an ad sold without sizes", () => {
    expect(adIdOf("2233")).toBeNull();
  });
});

describe("variationOf", () => {
  it("takes the colour and size Shopee appends to the item name", () => {
    expect(variationOf("Kit Camiseta - Básica - Preto,M")).toBe("Preto,M");
  });

  it("is empty when the title has no variation", () => {
    expect(variationOf("Kit Camiseta Básica")).toBe("");
  });
});

describe("matchAdVariant", () => {
  it("picks the combination whose colour and size both appear", () => {
    expect(matchAdVariant("Preto,M", VARIANTS)?.id).toBe("black-m");
  });

  it("tells G apart from GG", () => {
    expect(matchAdVariant("preto, gg", VARIANTS)?.id).toBe("black-gg");
  });

  it("matches a colour of several words regardless of accents and case", () => {
    expect(matchAdVariant("AZUL MARINHO / M", VARIANTS)?.id).toBe("navy-m");
  });

  it("returns null when the size alone fits more than one colour", () => {
    expect(matchAdVariant("M", VARIANTS)).toBeNull();
  });

  it("returns null when nothing fits", () => {
    expect(matchAdVariant("Branco,P", VARIANTS)).toBeNull();
  });

  it("returns null for an empty variation", () => {
    expect(matchAdVariant("  ", VARIANTS)).toBeNull();
  });

  it("never picks a product that has neither colour nor size", () => {
    expect(matchAdVariant("Preto,M", [{ id: "plain", color: null, size: null }])).toBeNull();
  });
});
