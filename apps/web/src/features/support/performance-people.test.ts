import { describe, expect, it } from "vitest";
import { supportGapText } from "./performance-people";

describe("supportGapText", () => {
  it("names the on-time rate when it fell under the minimum", () => {
    const text = supportGapText({
      onTime: { value: 0.71, sample: 17 },
      noReopen: { value: 0.82, sample: 17 },
    });

    expect(text).toBe("71% no prazo");
  });

  it("names the reopen rate when the person answers on time", () => {
    const text = supportGapText({
      onTime: { value: 1, sample: 12 },
      noReopen: { value: 0.75, sample: 12 },
    });

    expect(text).toBe("75% sem reabrir");
  });

  it("names the reopen rate when the on-time rate is unknown", () => {
    const text = supportGapText({
      onTime: { value: null, sample: 0 },
      noReopen: { value: 0.75, sample: 12 },
    });

    expect(text).toBe("75% sem reabrir");
  });
});
