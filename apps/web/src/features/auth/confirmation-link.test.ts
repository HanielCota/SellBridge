import { describe, expect, it } from "vitest";
import {
  CONFIRMATION_LINK_HINT,
  CONFIRMATION_LINK_LIFETIME_IN_SECONDS,
  CONFIRMATION_LINK_LIFETIME_TEXT,
} from "./confirmation-link";

// Regression (28/11/2026): the confirmation link used Better Auth's default of one hour, so a
// person who opened the e-mail later found it expired and stayed unconfirmed for weeks.
describe("confirmation link lifetime", () => {
  it("keeps the link working for a whole day", () => {
    expect(CONFIRMATION_LINK_LIFETIME_IN_SECONDS).toBe(24 * 60 * 60);
  });

  it("words the same lifetime the link has", () => {
    expect(CONFIRMATION_LINK_LIFETIME_TEXT).toBe("24 horas");
  });

  it("tells the person on the check-your-e-mail page how long the link works", () => {
    expect(CONFIRMATION_LINK_HINT).toContain("O link vale por 24 horas.");
  });
});
