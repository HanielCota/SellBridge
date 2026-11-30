import { describe, expect, it } from "vitest";
import { settingsSummary, tallyLabel, type SwitchRuleState } from "./settings-summary";

const rules: SwitchRuleState[] = [
  { section: "receiving", on: true, money: true, since: "2026-11-18T12:00:00Z" },
  { section: "receiving", on: false, money: true, since: null },
  { section: "signup", on: true, money: false, since: "2026-11-20T12:00:00Z" },
  { section: "deadlines", on: false, money: false, since: "2026-11-25T12:00:00Z" },
];

describe("settingsSummary", () => {
  it("counts rules on, money rules on and each topic", () => {
    const summary = settingsSummary(rules);

    expect(summary.rules).toEqual({ on: 2, total: 4 });
    expect(summary.money).toEqual({ on: 1, total: 2 });
    expect(summary.sections.receiving).toEqual({ on: 1, total: 2 });
  });

  it("takes the latest turn-on of a rule that is still on", () => {
    expect(settingsSummary(rules).lastTurnedOn?.toISOString()).toBe("2026-11-20T12:00:00.000Z");
    expect(settingsSummary([]).lastTurnedOn).toBeNull();
  });
});

describe("tallyLabel", () => {
  it("agrees in number", () => {
    expect(tallyLabel({ on: 1, total: 3 })).toBe("1 de 3 ligada");
    expect(tallyLabel({ on: 0, total: 2 })).toBe("0 de 2 ligadas");
  });
});
