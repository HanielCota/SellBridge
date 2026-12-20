import { describe, expect, it } from "vitest";
import { printsShipmentDocuments } from "./shipment-prints";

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
