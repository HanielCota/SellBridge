import { DangerCircleIcon, Wallet2Icon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import {
  SUPPLIER_ALREADY_POSTED_MESSAGE,
  SUPPLIER_CANCEL_REQUEST_HEADING,
  supplierCancelRequestMessage,
} from "@sellbridge/shared/buyer-cancel-request";
import {
  SUPPLIER_HOLD_LABELS,
  SUPPLIER_HOLD_MESSAGES,
  type PreparationHold,
} from "@sellbridge/shared/receiving-rules";
import { Link } from "@tanstack/react-router";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { canReportPosted } from "@/features/fulfillment/shipping-block";

interface HeldParcel {
  externalOrderId: string;
  orderStatus: string;
  status: string;
}

/** The buyer asked to cancel: red, because posting now loses the product. */
function CancelRequestAlert({ parcel }: { parcel: HeldParcel }) {
  const mayHavePosted = canReportPosted({ ...parcel, preparationHold: "buyer_cancel_request" });
  return (
    <Alert variant="destructive">
      <Icon icon={DangerCircleIcon} aria-hidden="true" />
      <AlertTitle>{SUPPLIER_CANCEL_REQUEST_HEADING}</AlertTitle>
      <AlertDescription className="space-y-2">
        <p>{supplierCancelRequestMessage(parcel.externalOrderId)}</p>
        {mayHavePosted ? <p>{SUPPLIER_ALREADY_POSTED_MESSAGE}</p> : null}
      </AlertDescription>
    </Alert>
  );
}

/**
 * Why the supplier cannot prepare the parcel yet, with what to do. In the panel, a parcel
 * waiting for the receiving account links to Recebimentos; the order link page has no panel.
 */
export function PreparationHoldAlert({
  hold,
  parcel,
  showAccountLink,
}: {
  hold: PreparationHold;
  parcel: HeldParcel;
  showAccountLink: boolean;
}) {
  if (hold === "buyer_cancel_request") {
    return <CancelRequestAlert parcel={parcel} />;
  }
  return (
    <Alert
      role="note"
      className="border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-100"
    >
      <Icon icon={Wallet2Icon} aria-hidden="true" />
      <AlertTitle>{SUPPLIER_HOLD_LABELS[hold]}</AlertTitle>
      <AlertDescription className="space-y-3 text-amber-900 dark:text-amber-200">
        <p>{SUPPLIER_HOLD_MESSAGES[hold]}</p>
        {hold === "receiving_account" && showAccountLink ? (
          <Button asChild className="bg-amber-400 text-amber-950 hover:bg-amber-300">
            <Link to="/fornecedor/painel/recebimentos">Ligar minha conta</Link>
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
