import { describe, expect, it } from "vitest";
import { LABEL_WAIT_INTERVAL_IN_MS, MAX_LABEL_WAIT_CHECKS, nextLabelWait } from "./label-wait";

describe("nextLabelWait", () => {
  it.each([1, 10, MAX_LABEL_WAIT_CHECKS - 1])(
    "checks again in 30 seconds after %i answers",
    (checks) => {
      expect(nextLabelWait(checks)).toEqual({
        kind: "retry",
        delayInMs: LABEL_WAIT_INTERVAL_IN_MS,
      });
    },
  );

  it.each([MAX_LABEL_WAIT_CHECKS, MAX_LABEL_WAIT_CHECKS + 5, Number.NaN, Infinity])(
    "stops checking after %s answers",
    (checks) => {
      expect(nextLabelWait(checks)).toEqual({ kind: "slow" });
    },
  );
});
