import { describe, expect, it } from "vitest";
import { stepAfter, stepBefore, stepToFix } from "./publish-steps";

describe("publish steps", () => {
  it("goes from the photos to the text and then to the price and store", () => {
    expect(stepAfter("fotos")).toBe("texto");
    expect(stepAfter("texto")).toBe("preco");
    expect(stepAfter("preco")).toBeNull();
  });

  it("goes back one step at a time and stops at the photos", () => {
    expect(stepBefore("preco")).toBe("texto");
    expect(stepBefore("texto")).toBe("fotos");
    expect(stepBefore("fotos")).toBeNull();
  });
});

describe("stepToFix", () => {
  it("returns to the text when the title is too short", () => {
    expect(stepToFix({ title: "curto", description: "" })).toBe("texto");
  });

  it("stays on the price when the text can go out", () => {
    expect(
      stepToFix({
        title: "Blusa canelada verde",
        description: "Blusa de tricô canelada, tamanho único.",
      }),
    ).toBe("preco");
  });
});
