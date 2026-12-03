import { useNavigate } from "@tanstack/react-router";
import { FilterTabs } from "@/components/data/filter-tabs";
import type { SettingsSection } from "@/features/settings/settings-sections";

export const SECTION_LABELS: Readonly<Record<SettingsSection, { label: string }>> = {
  geral: { label: "Geral" },
  notificacoes: { label: "Notificações" },
  seguranca: { label: "Segurança" },
  privacidade: { label: "Privacidade" },
};

/**
 * The settings' own menu: the same tab track as Suporte or Vendas above the open section. Each
 * pick writes `?secao=`, so a section can be shared and the back button works.
 */
export function SettingsNav({
  sections,
  open,
}: {
  sections: readonly SettingsSection[];
  open: SettingsSection;
}) {
  const navigate = useNavigate();
  return (
    <FilterTabs
      legend="Seções das configurações"
      value={open}
      tabs={sections.map((section) => ({ value: section, label: SECTION_LABELS[section].label }))}
      onChange={(section) =>
        void navigate({ to: "/configuracoes", search: { secao: section }, resetScroll: false })
      }
    />
  );
}
