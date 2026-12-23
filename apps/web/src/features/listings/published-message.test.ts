import { describe, expect, it } from "vitest";
import { publishedMessage } from "./published-message";

describe("publishedMessage", () => {
  it("names the only store", () => {
    expect(publishedMessage(["Ana Moda"], false)).toBe("O anúncio está indo ao ar na Ana Moda.");
  });

  it("counts the stores when there are several", () => {
    expect(publishedMessage(["Ana Moda", "Ana Store"], false)).toBe(
      "O anúncio está indo ao ar em 2 lojas.",
    );
  });

  it("says the listing waits for the cover the AI is still making", () => {
    expect(publishedMessage(["Ana Moda"], true)).toBe(
      "O anúncio vai ao ar na Ana Moda assim que a capa ficar pronta.",
    );
  });
});
