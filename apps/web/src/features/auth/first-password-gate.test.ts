import { describe, expect, it } from "vitest";
import { needsOwnPassword } from "./first-password-gate";

describe("needsOwnPassword", () => {
  it("sends a student still on the provisional password to pick her own", () => {
    expect(needsOwnPassword({ mustChangePassword: true, impersonatedBy: null })).toBe(true);
  });

  it("lets an account with its own password through", () => {
    expect(needsOwnPassword({ mustChangePassword: false, impersonatedBy: null })).toBe(false);
  });

  it("never stops a support visit there", () => {
    expect(needsOwnPassword({ mustChangePassword: true, impersonatedBy: "agent" })).toBe(false);
  });
});
