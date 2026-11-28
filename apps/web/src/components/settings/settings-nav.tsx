import { Link } from "@tanstack/react-router";
import {
  BellBingIcon,
  LockKeyholeIcon,
  ShieldCheckIcon,
  Tuning2Icon,
} from "@/components/icons/solar";
import { Icon, type IconData } from "@/components/icons/icon";
import type { SettingsSection } from "@/features/settings/settings-sections";

interface SectionLabel {
  label: string;
  icon: IconData;
}

export const SECTION_LABELS: Readonly<Record<SettingsSection, SectionLabel>> = {
  geral: { label: "Geral", icon: Tuning2Icon },
  notificacoes: { label: "Notificações", icon: BellBingIcon },
  seguranca: { label: "Segurança", icon: LockKeyholeIcon },
  privacidade: { label: "Privacidade", icon: ShieldCheckIcon },
};

/**
 * The settings' own menu: one row of tabs above the open section. Each entry is a link
 * (`?secao=`), so a section can be shared and the back button works.
 */
export function SettingsNav({
  sections,
  open,
}: {
  sections: readonly SettingsSection[];
  open: SettingsSection;
}) {
  return (
    <nav aria-label="Seções das configurações" className="settings-nav">
      {sections.map((section) => {
        const { label, icon } = SECTION_LABELS[section];
        return (
          <Link
            key={section}
            to="/configuracoes"
            search={{ secao: section }}
            aria-current={section === open ? "page" : undefined}
            // The router would light every entry: they share the path and differ only in `?secao=`.
            activeOptions={{ includeSearch: true }}
            resetScroll={false}
            className="settings-nav-item"
          >
            <Icon icon={icon} aria-hidden="true" className="settings-nav-icon" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
