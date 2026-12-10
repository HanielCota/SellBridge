import { describe, expect, it } from "vitest";
import { bridgeEntryFor, mayConfirmPendingLink } from "./loja-pronta-bridge";

const OWNER = {
  userId: "owner-1",
  isCustomer: true,
  impersonated: false,
  openedByPartnerBridge: false,
};

describe("bridgeEntryFor", () => {
  it("opens an account whose owner confirmed the link", () => {
    expect(bridgeEntryFor({ ownerConfirmed: true })).toBe("open");
  });

  it("sends a pending link to the owner's own sign-in instead of opening it", () => {
    expect(bridgeEntryFor({ ownerConfirmed: false })).toBe("confirm");
  });
});

describe("mayConfirmPendingLink", () => {
  it("lets the owner of the linked account confirm it", () => {
    expect(mayConfirmPendingLink(OWNER, "owner-1")).toBe(true);
  });

  it.each([
    ["another signed-in person", { userId: "someone-else" }],
    ["a support visit", { impersonated: true }],
    ["a session the Loja Pronta entry opened", { openedByPartnerBridge: true }],
    ["a team account", { isCustomer: false }],
  ])("refuses %s", (_case, change) => {
    expect(mayConfirmPendingLink({ ...OWNER, ...change }, "owner-1")).toBe(false);
  });
});
