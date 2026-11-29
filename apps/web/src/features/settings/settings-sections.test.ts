import { describe, expect, it } from "vitest";
import {
  openSettingsSection,
  settingsSearchSchema,
  visibleSettingsSections,
} from "./settings-sections";

describe("visibleSettingsSections", () => {
  it("lists every section for an account with a store", () => {
    expect(visibleSettingsSections({ teamOnly: false })).toEqual([
      "geral",
      "notificacoes",
      "seguranca",
      "privacidade",
    ]);
  });

  it("leaves the store notices out for a team member with no profile", () => {
    expect(visibleSettingsSections({ teamOnly: true })).toEqual([
      "geral",
      "seguranca",
      "privacidade",
    ]);
  });
});

describe("openSettingsSection", () => {
  const all = visibleSettingsSections({ teamOnly: false });

  it("opens the asked section", () => {
    expect(openSettingsSection("seguranca", all)).toBe("seguranca");
  });

  it("opens the first section when none is asked", () => {
    expect(openSettingsSection(undefined, all)).toBe("geral");
  });

  it("opens the first section when the account does not have the asked one", () => {
    expect(openSettingsSection("notificacoes", visibleSettingsSections({ teamOnly: true }))).toBe(
      "geral",
    );
  });
});

describe("settingsSearchSchema", () => {
  it("drops an unknown section instead of failing the page", () => {
    expect(settingsSearchSchema.parse({ secao: "qualquer" })).toEqual({ secao: undefined });
  });
});
