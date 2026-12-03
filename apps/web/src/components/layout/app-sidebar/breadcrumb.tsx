import { AltArrowRightIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { isSubItemActive, SUBMENUS } from "../sidebar-items";
import { footPageTrailOf, pageStepOf } from "./page-step";
import { sidebarMenu, type SidebarAccount } from "./sidebar-areas";
import { useMenuLocation } from "./sidebar-menu";

/** The steps to the page open now: its group (or area), its menu item and, inside it, the view. */
function useTrail(account: SidebarAccount): string[] {
  const menu = sidebarMenu(account);
  const location = useMenuLocation();
  const item = menu.items.find((candidate) => candidate.to === menu.activeTo);
  if (item === undefined) return footPageTrailOf(location.pathname);
  const entries = SUBMENUS[item.to] ?? [];
  const entry = entries.find((candidate) => isSubItemActive(candidate, entries, location));
  const section = item.group ?? menu.current?.label;
  const pageStep = entry?.label ?? pageStepOf(location.pathname);
  return [section, item.label, pageStep].filter((step): step is string => step !== undefined);
}

/**
 * Where you are, at the top of the page panel: "Vendas › Pedidos › Avaliações". The last step is
 * the page itself; the trail repeats the menu's names so the two always agree.
 */
export function PageBreadcrumb({ account }: { account: SidebarAccount }) {
  const trail = useTrail(account);
  if (trail.length === 0) return null;
  return (
    <nav aria-label="Você está em" className="page-breadcrumb">
      <ol>
        {trail.map((step, index) => (
          <li
            key={`${index}-${step}`}
            aria-current={index === trail.length - 1 ? "page" : undefined}
          >
            {index === 0 ? null : (
              <Icon icon={AltArrowRightIcon} aria-hidden="true" className="page-breadcrumb-arrow" />
            )}
            {step}
          </li>
        ))}
      </ol>
    </nav>
  );
}
