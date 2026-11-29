import { optionalParameter } from "@sellbridge/shared/schemas";
import { z } from "zod";

export const SETTINGS_SECTIONS = ["geral", "notificacoes", "seguranca", "privacidade"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** `?secao=` picks the open section; a missing or unknown value opens the first one. */
export const settingsSearchSchema = z.object({
  secao: optionalParameter(z.enum(SETTINGS_SECTIONS)),
});

/**
 * The sections this account has: a team member with no profile gets no store notices, so its
 * menu skips them.
 */
export function visibleSettingsSections({
  teamOnly,
}: {
  teamOnly: boolean;
}): readonly SettingsSection[] {
  return SETTINGS_SECTIONS.filter((section) => section !== "notificacoes" || !teamOnly);
}

/** The section to show: the asked one when the account has it, otherwise the first. */
export function openSettingsSection(
  asked: SettingsSection | undefined,
  visible: readonly SettingsSection[],
): SettingsSection {
  if (asked !== undefined && visible.includes(asked)) return asked;
  return visible[0] ?? "geral";
}
