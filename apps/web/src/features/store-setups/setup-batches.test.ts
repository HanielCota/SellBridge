import { describe, expect, it } from "vitest";
import { setupBatches } from "./setup-batches";

describe("setupBatches", () => {
  it("splits a twenty-product plan into four batches of five", () => {
    const ids = Array.from({ length: 20 }, (_, index) => index);

    expect(setupBatches(ids).map((batch) => batch.length)).toEqual([5, 5, 5, 5]);
  });

  it("keeps the order and the remainder in the last batch", () => {
    expect(setupBatches([1, 2, 3, 4, 5, 6, 7])).toEqual([
      [1, 2, 3, 4, 5],
      [6, 7],
    ]);
  });

  it("returns no batch for no products", () => {
    expect(setupBatches([])).toEqual([]);
  });
});
