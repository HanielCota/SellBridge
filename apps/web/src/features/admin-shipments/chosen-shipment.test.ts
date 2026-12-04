import { describe, expect, it } from "vitest";
import { toggleChosenShipment } from "./chosen-shipment";

describe("toggleChosenShipment", () => {
  it("opens the pressed parcel when none is chosen", () => {
    expect(toggleChosenShipment(undefined, "parcel-1")).toBe("parcel-1");
  });

  it("switches to the pressed parcel when another one is chosen", () => {
    expect(toggleChosenShipment("parcel-1", "parcel-2")).toBe("parcel-2");
  });

  it("closes the panel when the chosen parcel is pressed again", () => {
    expect(toggleChosenShipment("parcel-1", "parcel-1")).toBeUndefined();
  });
});
