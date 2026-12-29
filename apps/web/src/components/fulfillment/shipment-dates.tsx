import type { PreparationHold } from "@sellbridge/shared/receiving-rules";
import { SmartDate } from "@/components/data/smart-date";
import { useNow } from "@/hooks/use-now";
import { formatDeadline, formatPostingDeadline } from "@/lib/relative-time";

/** The dates a parcel shows under its supplier: delivery estimate, accept and dispatch times. */
export interface ShipmentDatesView {
  status: string;
  estimatedDeliveryAt?: Date | null;
  dispatchDeadlineAt?: Date | null;
  acceptBy?: Date | null;
  dispatchBy?: Date | null;
  preparationHold?: PreparationHold | null;
}

/** A supplier's own time runs to the minute: "amanhã às 09:00". */
function DeadlineTime({ date }: { date: Date }) {
  return (
    <time dateTime={date.toISOString()} suppressHydrationWarning>
      {formatDeadline(date)}
    </time>
  );
}

/**
 * The marketplace's posting deadline as every screen reads it ("hoje às 11:10", or "hoje" for a
 * whole day), never "há 3 horas"; the supplier's own time, to the minute.
 */
function DispatchBy({ shipment }: { shipment: ShipmentDatesView }) {
  const now = useNow();
  if (shipment.dispatchDeadlineAt) {
    const date = shipment.dispatchDeadlineAt;
    return (
      <time dateTime={date.toISOString()} suppressHydrationWarning>
        {formatPostingDeadline(date, now)}
      </time>
    );
  }
  return shipment.dispatchBy ? <DeadlineTime date={shipment.dispatchBy} /> : null;
}

export function ShipmentDates({ shipment }: { shipment: ShipmentDatesView }) {
  if (shipment.status === "shipped" && shipment.estimatedDeliveryAt) {
    return (
      <p className="text-sm text-muted-foreground">
        Entrega prevista: <SmartDate date={shipment.estimatedDeliveryAt} />
      </p>
    );
  }
  const atSupplier = ["forwarded", "accepted", "picking", "ready"].includes(shipment.status);
  // While the buyer's request to cancel is open the parcel must not be posted: no date to rush it.
  if (!atSupplier || shipment.preparationHold === "buyer_cancel_request") {
    return null;
  }
  const hasDispatch = Boolean(shipment.dispatchDeadlineAt ?? shipment.dispatchBy);
  return (
    <>
      {shipment.acceptBy ? (
        <p className="text-sm text-muted-foreground">
          Aceite até: <DeadlineTime date={shipment.acceptBy} />
        </p>
      ) : null}
      {hasDispatch ? (
        <p className="text-sm text-muted-foreground">
          Despachar até: <DispatchBy shipment={shipment} />
        </p>
      ) : null}
    </>
  );
}
