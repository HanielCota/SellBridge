import { describe, expect, it } from "vitest";
import { opensStatement } from "./financial-pages";

const DEFAULTS = {
  query: undefined,
  stage: undefined,
  page: 1,
  pageSize: 20,
  sort: "orderedAt",
  direction: "desc",
} as const;

describe("opensStatement", () => {
  it("keeps a plain summary address on the summary", () => {
    expect(opensStatement(DEFAULTS)).toBe(false);
  });

  it("sends an order search to the statement, as notifications link it", () => {
    expect(opensStatement({ ...DEFAULTS, query: "MOCK-2" })).toBe(true);
  });

  it("sends the list's own controls to the statement", () => {
    expect(opensStatement({ ...DEFAULTS, stage: "issue" })).toBe(true);
    expect(opensStatement({ ...DEFAULTS, page: 2 })).toBe(true);
    expect(opensStatement({ ...DEFAULTS, pageSize: 50 })).toBe(true);
    expect(opensStatement({ ...DEFAULTS, sort: "profit" })).toBe(true);
    expect(opensStatement({ ...DEFAULTS, direction: "asc" })).toBe(true);
  });
});
