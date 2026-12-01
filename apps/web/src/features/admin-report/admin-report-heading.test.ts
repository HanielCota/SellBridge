import { resolveReportPeriod } from "@sellbridge/shared/report-period";
import type { QueueRow } from "@sellbridge/shared/support-performance";
import { describe, expect, it } from "vitest";
import { queueNowOf, reportHeadingLine, shortRangeLabel } from "./admin-report-heading";

const NOW = new Date("2026-11-30T08:16:00.000Z");

describe("shortRangeLabel", () => {
  it("names the month once inside one month", () => {
    expect(shortRangeLabel("2026-11-01", "2026-11-30")).toBe("1 a 30 de novembro");
  });

  it("names both months across two", () => {
    expect(shortRangeLabel("2026-10-28", "2026-11-03")).toBe("28 de outubro a 3 de novembro");
  });

  it("adds the years only across a new year", () => {
    expect(shortRangeLabel("2026-12-28", "2027-01-03")).toBe(
      "28 de dezembro de 2026 a 3 de janeiro de 2027",
    );
  });
});

describe("reportHeadingLine", () => {
  it("says partial once, with the time of the numbers", () => {
    const period = resolveReportPeriod({ mes: "2026-11" }, NOW);

    const line = reportHeadingLine(period, NOW.toISOString());

    expect(line).toBe("1 a 30 de novembro · parcial, números até hoje às 05:16");
  });

  it("calls a past month closed", () => {
    const period = resolveReportPeriod({ mes: "2026-10" }, NOW);

    expect(reportHeadingLine(period, NOW.toISOString())).toBe("1 a 31 de outubro · mês fechado");
  });
});

function queueRow(overrides: Partial<QueueRow>): QueueRow {
  return {
    ticketId: "t",
    origin: "seller",
    category: "order",
    situationId: null,
    assigneeId: "ana",
    awaitingSince: null,
    overdue: false,
    ...overrides,
  };
}

describe("queueNowOf", () => {
  it("counts open, late and unassigned tickets with the late limit", () => {
    const queue = [
      queueRow({ overdue: true }),
      queueRow({ assigneeId: null }),
      queueRow({ assigneeId: null, overdue: true }),
    ];

    expect(queueNowOf(queue)).toEqual({ open: 3, overdue: 2, overdueLimit: 2, unassigned: 2 });
  });
});
