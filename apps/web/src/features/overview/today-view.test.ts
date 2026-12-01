import { describe, expect, it } from "vitest";
import { todayView } from "./today-view";

describe("todayView", () => {
  it("waits for the counts instead of saying everything is done", () => {
    expect(todayView(true, 0)).toBe("loading");
  });

  it("says everything is done only once the counts came back empty", () => {
    expect(todayView(false, 0)).toBe("clear");
  });

  it("lists what is already known, even while the counts load", () => {
    expect(todayView(true, 1)).toBe("list");
  });
});
