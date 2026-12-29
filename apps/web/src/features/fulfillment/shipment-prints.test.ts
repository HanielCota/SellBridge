import { describe, expect, it } from "vitest";
import { printsIdentificationLabel, printsShipmentDocuments } from "./shipment-prints";

describe("printsShipmentDocuments", () => {
  it("hides the prints from the reseller when the supplier ships the parcel", () => {
    expect(printsShipmentDocuments("reseller", "supplier")).toBe(false);
  });

  it("keeps the prints for the supplier", () => {
    expect(printsShipmentDocuments("supplier", "supplier")).toBe(true);
  });

  it("keeps the prints for a parcel the reseller ships herself", () => {
    expect(printsShipmentDocuments("reseller", "seller")).toBe(true);
  });
});

describe("printsIdentificationLabel", () => {
  it("prints none while the buyer's request to cancel is open", () => {
    expect(printsIdentificationLabel("buyer_cancel_request")).toBe(false);
    expect(printsIdentificationLabel(null)).toBe(true);
  });
});
