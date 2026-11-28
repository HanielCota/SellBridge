import { ArrowRightIcon } from "@/components/icons/solar";
import type { BillingPlan } from "@sellbridge/shared/billing";
import { formatCents } from "@sellbridge/shared/money";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import { DisabledHint } from "@/components/ui/hint";
import { subscribeBilling } from "@/features/billing/billing.functions";
import {
  currentPlanOf,
  hasLiveSubscription,
  priceOf,
  useBillingAction,
  type BillingData,
} from "./billing-data";
import { PaymentMethodDialog, PlanChangeDialog, type PaymentMethod } from "./billing-dialogs";
import { planCardState } from "./plan-card-state";

/** The monthly price the server quotes, or the list price before it answers. */
export function monthlyPriceOf(data: BillingData, plan: BillingPlan): number {
  return priceOf(data, plan.id) ?? plan.priceCents;
}

function SubscribeDialog({
  plan,
  priceCents,
  onClose,
}: {
  plan: BillingPlan;
  priceCents: number;
  onClose: () => void;
}) {
  const subscribe = useBillingAction(
    async (method: PaymentMethod) => subscribeBilling({ data: { plan: plan.id, method } }),
    "Assinatura criada.",
  );
  return (
    <PaymentMethodDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Como você quer pagar o ${plan.name}?`}
      description={`${formatCents(priceCents)} por mês. O pagamento é feito na página segura do Asaas.`}
      pending={subscribe.isPending}
      onChoose={(method) => subscribe.mutate(method)}
    />
  );
}

/** New subscription or plan change, whichever fits the account, for the plan picked. */
export function PlanCheckout({
  data,
  plan,
  onClose,
}: {
  data: BillingData;
  plan: BillingPlan | null;
  onClose: () => void;
}) {
  if (plan === null) return null;
  if (!hasLiveSubscription(data)) {
    return (
      <SubscribeDialog plan={plan} priceCents={monthlyPriceOf(data, plan)} onClose={onClose} />
    );
  }
  return (
    <PlanChangeDialog
      data={data}
      target={plan}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    />
  );
}

/**
 * The one button that buys or changes to a plan. Null when the plan cannot be picked from here
 * (in use, scheduled, a courtesy, billing off): the caller says why in its own place.
 */
export function PlanBuyButton({
  data,
  plan,
  label,
  variant = "default",
  onChoose,
}: {
  data: BillingData;
  plan: BillingPlan;
  label?: string;
  /** Green only on the page's one main offer; the other plans use the quiet look. */
  variant?: "default" | "secondary";
  onChoose: (plan: BillingPlan) => void;
}) {
  const isCurrent = currentPlanOf(data)?.id === plan.id;
  const state = planCardState(plan, data, isCurrent);
  if (state.kind !== "button") return null;
  const button = (
    <Button
      variant={variant}
      className="h-auto min-h-11 w-full py-2.5 text-center whitespace-normal sm:w-auto"
      disabled={state.reason !== null}
      onClick={() => onChoose(plan)}
    >
      {label ?? state.label}
      <Icon icon={ArrowRightIcon} data-icon="inline-end" aria-hidden="true" />
    </Button>
  );
  if (state.reason === null) return button;
  return <DisabledHint reason={state.reason}>{button}</DisabledHint>;
}
