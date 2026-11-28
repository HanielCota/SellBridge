import { Location01Icon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icons/icon";
import { Link } from "@tanstack/react-router";
import { buttonVariants } from "@/components/ui/button";

/** From a parcel with a code to the Rastreio tab, opened on its order. */
export function TrackParcelLink({ orderId }: { orderId: string }) {
  return (
    <Link
      to="/pedidos"
      search={{ view: "tracking", trackOrder: orderId }}
      className={buttonVariants({ variant: "outline" })}
    >
      <Icon icon={Location01Icon} aria-hidden="true" />
      Acompanhar rastreio
    </Link>
  );
}
