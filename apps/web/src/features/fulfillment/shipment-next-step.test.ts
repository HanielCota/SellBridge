import { describe, expect, it } from "vitest";
import { resellerWaitsForAccept, shipmentNextStep } from "./shipment-next-step";

describe("shipmentNextStep", () => {
  it("leaves the accept of a supplier's parcel to the supplier", () => {
    expect(shipmentNextStep("forwarded", "reseller", "supplier")).toBeNull();
    expect(shipmentNextStep("forwarded", "supplier", "supplier")).toBe("accepted");
  });

  it("still lets the reseller record the later steps the supplier confirmed", () => {
    expect(shipmentNextStep("accepted", "reseller", "supplier")).toBe("picking");
  });

  it("keeps the delivery out of the supplier's steps", () => {
    expect(shipmentNextStep("shipped", "supplier", "supplier")).toBeNull();
    expect(shipmentNextStep("shipped", "reseller", "supplier")).toBe("delivered");
  });
});

describe("resellerWaitsForAccept", () => {
  it("tells the reseller who accepts a supplier's parcel", () => {
    expect(resellerWaitsForAccept("forwarded", "reseller", "supplier")).toBe(true);
  });

  it("says nothing once accepted, to the supplier, or on the reseller's own parcel", () => {
    expect(resellerWaitsForAccept("accepted", "reseller", "supplier")).toBe(false);
    expect(resellerWaitsForAccept("forwarded", "supplier", "supplier")).toBe(false);
    expect(resellerWaitsForAccept("forwarded", "reseller", "seller")).toBe(false);
  });
});
