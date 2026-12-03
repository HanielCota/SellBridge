import { describe, expect, it } from "vitest";
import { threadLineDelayInMs } from "./thread-entrance";

describe("threadLineDelayInMs", () => {
  it("lets a short thread enter line by line from the top", () => {
    expect([0, 1, 2].map((index) => threadLineDelayInMs(index, 3, false))).toEqual([0, 50, 100]);
  });

  it("shows the older lines of a long thread without motion", () => {
    expect(threadLineDelayInMs(0, 10, false)).toBeNull();
    expect(threadLineDelayInMs(2, 10, false)).toBeNull();
    expect(threadLineDelayInMs(3, 10, false)).toBe(0);
    expect(threadLineDelayInMs(9, 10, false)).toBe(300);
  });

  it("lets a line that arrives later enter at once", () => {
    expect(threadLineDelayInMs(10, 11, true)).toBe(0);
  });
});
