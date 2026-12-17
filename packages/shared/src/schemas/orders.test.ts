import { describe, expect, it } from "vitest";
import { ORDER_STATUS_LABELS } from "./orders";

describe("ORDER_STATUS_LABELS", () => {
  it("says the buyer paid, so it is not read as the supplier being paid", () => {
    expect(ORDER_STATUS_LABELS.paid).toBe("Comprador pagou");
  });
});
