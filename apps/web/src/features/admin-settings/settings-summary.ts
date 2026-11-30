export type SettingsSection = "receiving" | "signup" | "deadlines";

export interface SwitchRuleState {
  section: SettingsSection;
  on: boolean;
  money: boolean;
  /** When the rule was turned on; null while off or unknown. */
  since: string | Date | null;
}

interface Tally {
  on: number;
  total: number;
}

export interface SettingsSummary {
  rules: Tally;
  money: Tally;
  sections: Record<SettingsSection, Tally>;
  /** The latest moment a rule that is on was turned on. */
  lastTurnedOn: Date | null;
}

function tally(rules: readonly SwitchRuleState[]): Tally {
  return { on: rules.filter((rule) => rule.on).length, total: rules.length };
}

function latestSince(rules: readonly SwitchRuleState[]): Date | null {
  const times = rules
    .filter((rule) => rule.on && rule.since !== null)
    .map((rule) => new Date(rule.since ?? 0).getTime())
    .filter((time) => Number.isFinite(time));
  return times.length === 0 ? null : new Date(Math.max(...times));
}

/** The numbers above the settings: rules on, money rules on, per topic and the latest change. */
export function settingsSummary(rules: readonly SwitchRuleState[]): SettingsSummary {
  return {
    rules: tally(rules),
    money: tally(rules.filter((rule) => rule.money)),
    sections: {
      receiving: tally(rules.filter((rule) => rule.section === "receiving")),
      signup: tally(rules.filter((rule) => rule.section === "signup")),
      deadlines: tally(rules.filter((rule) => rule.section === "deadlines")),
    },
    lastTurnedOn: latestSince(rules),
  };
}

/** "2 de 3 ligadas". */
export function tallyLabel({ on, total }: Tally): string {
  return `${on} de ${total} ${on === 1 ? "ligada" : "ligadas"}`;
}
