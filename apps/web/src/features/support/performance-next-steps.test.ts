import { describe, expect, it } from "vitest";
import { remainingQueueItems } from "./performance-next-steps";

const overdue = { kind: "overdue" };
const unassigned = { kind: "unassigned" };
const firstRising = { kind: "rising_subject", subject: "late" };
const secondRising = { kind: "rising_subject", subject: "refund" };
const anaNeedsSupport = { kind: "needs_support", agentId: "ana" };
const beaNeedsSupport = { kind: "needs_support", agentId: "bea" };

describe("remainingQueueItems", () => {
  it("keeps every queue item when no step covers it", () => {
    expect(remainingQueueItems([overdue, unassigned], [])).toEqual([overdue, unassigned]);
  });

  it("leaves out the late tickets once a step asks to answer them", () => {
    expect(remainingQueueItems([overdue, unassigned], [{ key: "overdue" }])).toEqual([unassigned]);
  });

  it("leaves out only the person the support step names", () => {
    expect(
      remainingQueueItems([anaNeedsSupport, beaNeedsSupport], [{ key: "support-ana" }]),
    ).toEqual([beaNeedsSupport]);
  });

  it("leaves out only the first rising subject, the one the step talks about", () => {
    expect(remainingQueueItems([firstRising, secondRising], [{ key: "rising" }])).toEqual([
      secondRising,
    ]);
  });
});
