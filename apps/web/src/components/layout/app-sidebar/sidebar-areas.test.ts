import { describe, expect, it } from "vitest";
import { openRailFootPage } from "./sidebar-areas";

describe("openRailFootPage", () => {
  it("names the settings page and the support pages under it", () => {
    expect(openRailFootPage("/configuracoes", null)).toBe("/configuracoes");
    expect(openRailFootPage("/suporte", "/suporte")).toBe("/suporte");
    expect(openRailFootPage("/suporte/conversas/abc", "/suporte")).toBe("/suporte");
  });

  it("leaves a page a menu item owns to the menu", () => {
    expect(openRailFootPage("/suporte/revendedores", "/suporte/revendedores")).toBeNull();
  });

  it("ignores pages that only share the start of the name", () => {
    expect(openRailFootPage("/suportes", null)).toBeNull();
    expect(openRailFootPage("/dashboard", "/dashboard")).toBeNull();
  });
});
