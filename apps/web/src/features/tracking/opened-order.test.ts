import { describe, expect, it } from "vitest";
import { showsOpenedOrder } from "./opened-order";

const OPENED = { trackOrder: "order-1", searched: null, looking: false, fieldError: null };

describe("showsOpenedOrder", () => {
  it("shows the order opened from the list while nothing else is going on", () => {
    expect(showsOpenedOrder(OPENED)).toBe(true);
  });

  it("hides the opened order while a new search runs, before the address drops it", () => {
    expect(showsOpenedOrder({ ...OPENED, looking: true })).toBe(false);
  });

  it("hides the opened order once the field shows a message", () => {
    expect(showsOpenedOrder({ ...OPENED, fieldError: "Confira o código" })).toBe(false);
  });
});
