import { describe, expect, it } from "vitest";
import { leftForLogin } from "./left-for-login";

describe("leftForLogin", () => {
  it("is true when an app page sends the tab to the login", () => {
    expect(leftForLogin("/dashboard", "/login")).toBe(true);
  });

  it("is false for the first page the tab opens", () => {
    expect(leftForLogin(undefined, "/login")).toBe(false);
  });

  it("is false while the tab stays on the login or moves between app pages", () => {
    expect(leftForLogin("/login", "/login")).toBe(false);
    expect(leftForLogin("/dashboard", "/pedidos")).toBe(false);
    expect(leftForLogin("/login", "/dashboard")).toBe(false);
  });
});
