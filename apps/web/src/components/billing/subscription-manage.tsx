import type { ReactElement } from "react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DisabledHint } from "@/components/ui/hint";
import {
  changeBillingPaymentMethod,
  openBillingPayment,
} from "@/features/billing/billing.functions";
import {
  hasLiveSubscription,
  lastDayLabel,
  OWNER_ONLY_REASON,
  paymentToFix,
  useBillingAction,
  type BillingData,
} from "./billing-data";
import { PaymentMethodDialog, type PaymentMethod } from "./billing-dialogs";
import { SubscriptionCancel } from "./subscription-cancel";

export function OwnerButton({ data, children }: { data: BillingData; children: ReactElement }) {
  if (data.canManage) return children;
  return <DisabledHint reason={OWNER_ONLY_REASON}>{children}</DisabledHint>;
}

export function PayNowButton({ data }: { data: BillingData }) {
  const pay = useBillingAction(async () => openBillingPayment(), "Pagamento aberto.");
  return (
    <OwnerButton data={data}>
      <Button
        className="w-full sm:w-auto"
        disabled={!data.canManage || pay.isPending}
        onClick={() => pay.mutate(undefined)}
      >
        {pay.isPending ? "Abrindo..." : "Pagar agora"}
      </Button>
    </OwnerButton>
  );
}

function PaymentMethodChange({ data }: { data: BillingData }) {
  const [open, setOpen] = useState(false);
  const method = useBillingAction(
    async (chosen: PaymentMethod) => changeBillingPaymentMethod({ data: { method: chosen } }),
    "Forma de pagamento atualizada.",
  );
  const periodEnd = data.subscription?.periodEnd ?? null;
  const from =
    periodEnd === null
      ? "Vale a partir da próxima mensalidade."
      : `Vale a partir da próxima mensalidade, em ${lastDayLabel(periodEnd)}.`;
  return (
    <>
      <OwnerButton data={data}>
        <Button variant="ghost" disabled={!data.canManage} onClick={() => setOpen(true)}>
          Trocar forma de pagamento
        </Button>
      </OwnerButton>
      <PaymentMethodDialog
        open={open}
        onOpenChange={setOpen}
        title="Como você quer pagar daqui em diante?"
        description={from}
        pending={method.isPending}
        onChoose={(chosen) => method.mutate(chosen, { onSuccess: () => setOpen(false) })}
      />
    </>
  );
}

/** The quiet account actions of a renewing subscription, kept apart from the plan offer. */
export function SubscriptionManage({ data, askCancel }: { data: BillingData; askCancel: boolean }) {
  if (!hasLiveSubscription(data)) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {paymentToFix(data) ? null : <PaymentMethodChange data={data} />}
      <SubscriptionCancel data={data} askNow={askCancel} />
    </div>
  );
}
