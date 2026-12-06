import { describe, expect, it } from "vitest";
import { creationReference, pendingCreationOf } from "./creation-reference";

describe("pendingCreationOf", () => {
  it("reads back the reference, plan and time it was reserved with", () => {
    const reservedAt = new Date("2026-12-05T13:00:00Z");

    const creation = pendingCreationOf(creationReference("ref-1", "pro", reservedAt));

    expect(creation).toEqual({ reference: "ref-1", planId: "pro", reservedAt });
  });

  it("reads a reservation saved before the plan and time were kept", () => {
    const creation = pendingCreationOf("creating:ref-1");

    expect(creation).toEqual({ reference: "ref-1", planId: null, reservedAt: null });
  });

  it("is null for a reference waiting on something else", () => {
    expect(pendingCreationOf("charge:pay_1")).toBeNull();
    expect(pendingCreationOf(null)).toBeNull();
  });
});
