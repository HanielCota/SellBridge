import { describe, expect, it } from "vitest";
import { resellerLabel } from "./reseller-name";

describe("resellerLabel", () => {
  it("shows the registered name with the shop in parentheses", () => {
    expect(resellerLabel("Maria Silva", "Bella Moda")).toBe("Maria Silva (loja Bella Moda)");
  });

  it("shows the name once when the registration and the shop are the same", () => {
    expect(resellerLabel("Bella Moda", "Bella Moda")).toBe("Bella Moda");
  });

  it("falls back to the shop when the registered name is blank", () => {
    expect(resellerLabel("  ", "Bella Moda")).toBe("Bella Moda");
  });
});
