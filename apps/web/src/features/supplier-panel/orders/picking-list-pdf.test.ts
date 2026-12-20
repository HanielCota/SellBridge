import { describe, expect, it } from "vitest";
import { fitText, printableText, wrapText } from "./picking-list-pdf";

/** One unit per character: easy widths to reason about. */
const widthOf = (text: string) => text.length;

describe("printableText", () => {
  it("keeps accents and swaps what the font cannot print for a question mark", () => {
    const supported = new Set(
      Array.from("Blusa çãé ", (character) => character.codePointAt(0) ?? 0),
    );

    expect(printableText("Blusa çãé ✨", supported)).toBe("Blusa çãé ?");
  });
});

describe("fitText", () => {
  it("keeps a text that fits", () => {
    expect(fitText("Vestido", 10, widthOf)).toBe("Vestido");
  });

  it("cuts a longer text and ends it in an ellipsis", () => {
    expect(fitText("Vestido midi preto", 8, widthOf)).toBe("Vestido…");
  });
});

describe("wrapText", () => {
  it("breaks between words", () => {
    expect(wrapText("Vestido midi preto", 12, 2, widthOf)).toEqual(["Vestido midi", "preto"]);
  });

  it("cuts the last line when the text needs more lines than allowed", () => {
    expect(wrapText("Vestido midi preto de alcinha", 12, 2, widthOf)).toEqual([
      "Vestido midi",
      "preto de al…",
    ]);
  });

  it("cuts a first word longer than the line when more words follow it", () => {
    expect(wrapText("Vestidomidipreto curto", 12, 2, widthOf)).toEqual(["Vestidomidi…", "curto"]);
  });

  it("gives no line for an empty text", () => {
    expect(wrapText("  ", 12, 2, widthOf)).toEqual([]);
  });
});
