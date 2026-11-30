import type { ShipmentDelay } from "@sellbridge/shared/shipment-delay";
import { SHIPMENT_DELAY_LABELS } from "@sellbridge/shared/shipment-delay";
import { TonePill, type StatusTone } from "@/components/data/tone-status";
import { SHIPMENT_DELAY_HINTS } from "@/components/icons/action-icons";
import { HintedText } from "@/components/ui/hint";

// A missed deadline is a problem to chase; a parcel that seems delivered only asks for a check.
const DELAY_TONES: Readonly<Record<ShipmentDelay, StatusTone>> = {
  accept_overdue: "danger",
  dispatch_overdue: "danger",
  delivery_overdue: "danger",
  awaiting_confirmation: "info",
};

/** A parcel's late warning as a status pill, with its explanation on hover, in every order list. */
export function ShipmentDelayNote({ delay }: { delay: ShipmentDelay }) {
  return (
    <HintedText label={SHIPMENT_DELAY_HINTS[delay] ?? SHIPMENT_DELAY_LABELS[delay]}>
      <TonePill tone={DELAY_TONES[delay]} label={SHIPMENT_DELAY_LABELS[delay]} />
    </HintedText>
  );
}
