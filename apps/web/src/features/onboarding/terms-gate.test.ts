import { describe, expect, it } from "vitest";
import { needsTermsAcceptance } from "./terms-gate";

// Item 26.a (L4): whoever has not accepted the terms in force accepts before using the app, the
// Google sign-up included; an admin visiting a customer is not sent there
// (the page still opens for them, see the route).
describe("needsTermsAcceptance", () => {
  it("asks whoever has not accepted the terms in force", () => {
    expect(needsTermsAcceptance({ termsAccepted: false, impersonatedBy: null })).toBe(true);
    expect(needsTermsAcceptance({ termsAccepted: true, impersonatedBy: null })).toBe(false);
  });

  it("never sends an admin's visit to the terms", () => {
    expect(needsTermsAcceptance({ termsAccepted: false, impersonatedBy: "admin-1" })).toBe(false);
  });
});
