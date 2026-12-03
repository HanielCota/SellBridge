import { describe, expect, it } from "vitest";
import { homeDeadlineLines } from "./home-deadline";

const NOW = new Date("2026-12-01T13:00:00Z");

describe("homeDeadlineLines", () => {
  it("says what to do, in how long and by when on the clock", () => {
    const lines = homeDeadlineLines(
      { kind: "dispatch", at: new Date("2026-12-02T00:30:00Z") },
      NOW,
    );

    expect(lines).toEqual({ main: "Postar em 11 h 30 min", until: "até hoje, 21:30" });
  });

  it("names tomorrow for a deadline on the next day", () => {
    const lines = homeDeadlineLines({ kind: "accept", at: new Date("2026-12-02T15:00:00Z") }, NOW);

    expect(lines.main.startsWith("Aceitar em")).toBe(true);
    expect(lines.until).toBe("até amanhã, 12:00");
  });

  it("says the end of today for a deadline at midnight", () => {
    const lines = homeDeadlineLines(
      { kind: "dispatch", at: new Date("2026-12-02T03:00:00Z") },
      NOW,
    );

    expect(lines.until).toBe("até o fim de hoje");
  });

  it("keeps a late deadline as how late it is, without a clock", () => {
    const lines = homeDeadlineLines(
      { kind: "dispatch", at: new Date("2026-12-01T10:00:00Z") },
      NOW,
    );

    expect(lines).toEqual({ main: "Atrasado há 3 h", until: null });
  });
});
