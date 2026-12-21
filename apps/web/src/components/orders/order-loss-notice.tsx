import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { orderLossSentence } from "@/features/orders/order-loss";

/** A sale that loses money says so before it goes to the supplier; nothing when it pays. */
export function OrderLossNotice({ lossCents }: { lossCents: number | null }) {
  if (lossCents === null) {
    return null;
  }
  return (
    <Alert variant="destructive">
      <AlertTitle>Venda com prejuízo</AlertTitle>
      <AlertDescription>
        {/* Full red: the alert's 90% red sits on the AA edge in the dark theme. */}
        <p className="text-destructive">{orderLossSentence(lossCents)}</p>
      </AlertDescription>
    </Alert>
  );
}
