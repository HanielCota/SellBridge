import type { ShipmentDelay } from "@sellbridge/shared/shipment-delay";
import { SHIPMENT_DELAY_LABELS } from "@sellbridge/shared/shipment-delay";
import { Icon } from "@/components/icons/icon";
import { ACTION_ICONS, SHIPMENT_DELAY_HINTS } from "@/components/icons/action-icons";
import { HintedText } from "@/components/ui/hint";

const OverdueIcon = ACTION_ICONS.overdue.icon;

/** A parcel's late warning with its explanation on hover: the same in every order list. */
export function ShipmentDelayNote({ delay }: { delay: ShipmentDelay }) {
  return (
    <HintedText
      label={SHIPMENT_DELAY_HINTS[delay] ?? SHIPMENT_DELAY_LABELS[delay]}
      className="inline-flex items-center gap-1.5 text-footnote font-medium whitespace-nowrap"
    >
      <Icon
        icon={OverdueIcon}
        className="size-3.5 shrink-0 text-amber-600 dark:text-amber-500"
        weight="bold"
        aria-hidden="true"
      />
      {SHIPMENT_DELAY_LABELS[delay]}
    </HintedText>
  );
}
