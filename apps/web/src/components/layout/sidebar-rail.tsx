import { useId, type ReactNode } from "react";
import { SolarIcon, type SolarIconName } from "./solar-icon";

/** The sidebar's top-level parts: the account's own pages and, for the team, theirs. */
export type SidebarArea = "business" | "administration";

export interface RailArea {
  area: SidebarArea;
  /** Name under the icon, also the entry's accessible name. */
  label: string;
  icon: SolarIconName;
  /** Something in the area waits for the user: a dot on the icon, the panel says what. */
  needsAttention: boolean;
}

function RailItemContent({ item, active }: { item: RailArea; active: boolean }) {
  return (
    <>
      <span className="staff-rail-tile" data-active={active}>
        <SolarIcon name={item.icon} className="size-5" />
        {item.needsAttention ? <span aria-hidden="true" className="staff-rail-dot" /> : null}
      </span>
      <span className="staff-rail-label">{item.label}</span>
    </>
  );
}

/**
 * The narrow column beside the menu: one entry per area, the open one raised. With a single area
 * there is nothing to switch, so it only marks where the menu is.
 */
export function SidebarRail({
  areas,
  activeArea,
  panelId,
  onSelect,
  brand,
}: {
  areas: readonly RailArea[];
  activeArea: SidebarArea;
  panelId: string;
  onSelect: (area: SidebarArea) => void;
  brand: ReactNode;
}) {
  const canSwitch = areas.length > 1;
  const attentionId = useId();
  return (
    <div className="staff-rail">
      {brand}
      <div className="staff-rail-items">
        <span id={attentionId} hidden>
          Há itens que precisam de atenção
        </span>
        {areas.map((item) => {
          const active = item.area === activeArea;
          if (!canSwitch) {
            return (
              <div key={item.area} className="staff-rail-item" aria-hidden="true">
                <RailItemContent item={item} active={active} />
              </div>
            );
          }
          return (
            <button
              key={item.area}
              type="button"
              className="staff-rail-item"
              aria-pressed={active}
              aria-controls={panelId}
              aria-describedby={item.needsAttention ? attentionId : undefined}
              onClick={() => onSelect(item.area)}
            >
              <RailItemContent item={item} active={active} />
            </button>
          );
        })}
      </div>
    </div>
  );
}
