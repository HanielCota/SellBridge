import type { SubjectPerformance } from "@sellbridge/shared/support-performance";
import { describe, expect, it } from "vitest";
import { subjectFactsText, topicSummaries } from "./performance-subjects";

function subject(overrides: Partial<SubjectPerformance>): SubjectPerformance {
  return {
    origin: "seller",
    category: "order",
    situationId: null,
    opened: { current: 1, previous: 0 },
    resolved: 1,
    resolveMinutes: 60,
    noReopen: { value: 1, sample: 1 },
    rating: { value: null, sample: 0 },
    bestAgentId: null,
    ...overrides,
  };
}

describe("topicSummaries", () => {
  it("pools each topic's rates by sample and puts the busiest topic first", () => {
    const topics = topicSummaries([
      subject({ category: "store", opened: { current: 2, previous: 1 } }),
      subject({
        situationId: "late",
        opened: { current: 3, previous: 1 },
        noReopen: { value: 1, sample: 3 },
      }),
      subject({
        situationId: "tracking",
        opened: { current: 5, previous: 2 },
        noReopen: { value: 0.5, sample: 1 },
      }),
    ]);

    expect(topics.map((topic) => [topic.category, topic.opened, topic.previous])).toEqual([
      ["order", 8, 3],
      ["store", 2, 1],
    ]);
    expect(topics[0]?.noReopen).toEqual({ value: 0.875, sample: 4 });
    expect(topics[0]?.subjects.map((item) => item.situationId)).toEqual(["tracking", "late"]);
  });
});

describe("subjectFactsText", () => {
  it("leaves out the figures that were never measured", () => {
    const text = subjectFactsText({
      resolveMinutes: 18 * 60,
      noReopen: { value: 0.67, sample: 3 },
      rating: { value: null, sample: 0 },
    });

    expect(text).toBe("18 h para resolver · 67% sem reabrir");
  });

  it("returns nothing when no figure was measured", () => {
    const text = subjectFactsText({
      resolveMinutes: null,
      noReopen: { value: null, sample: 0 },
      rating: { value: null, sample: 0 },
    });

    expect(text).toBeNull();
  });
});
