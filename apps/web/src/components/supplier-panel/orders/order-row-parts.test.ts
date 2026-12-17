import { describe, expect, it } from "vitest";
import { liveUrgency } from "./countdown-badge";

describe("liveUrgency", () => {
  it("counts down against the clock, turning overdue once the deadline passes", () => {
    const deadline = { kind: "dispatch" as const, at: new Date("2026-10-16T12:00:00.000Z") };
    expect(liveUrgency(deadline, new Date("2026-10-16T11:00:00.000Z"))).toEqual({
      urgency: "danger",
      label: "Despacho em 1 h",
    });
    expect(liveUrgency(deadline, new Date("2026-10-16T14:00:00.000Z"))).toEqual({
      urgency: "overdue",
      label: "Despacho atrasado há 2 h",
    });
    expect(liveUrgency(null, new Date())).toEqual({ urgency: "normal", label: "Sem prazo" });
  });
});
