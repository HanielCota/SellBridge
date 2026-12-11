import { describe, expect, it } from "vitest";
import { resellerStepNote } from "./reseller-step-note";

describe("resellerStepNote", () => {
  it("tells the reseller to record a step only once the supplier confirmed it", () => {
    expect(resellerStepNote("picking", "supplier")).toBe(
      "Use só se o fornecedor já te confirmou que começou a separar e não marcou aqui.",
    );
  });

  it("says nothing on the reseller's own parcel", () => {
    expect(resellerStepNote("picking", "seller")).toBeNull();
  });

  it("says nothing for the delivery, which the reseller confirms", () => {
    expect(resellerStepNote("delivered", "supplier")).toBeNull();
  });
});
