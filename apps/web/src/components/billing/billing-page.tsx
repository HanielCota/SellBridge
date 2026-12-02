import type { BillingPlan, BillingPlanId } from "@sellbridge/shared/billing";
import { useCallback, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { useBillingData } from "./billing-data";
import { BillingPixProvider } from "./billing-pix";
import { BillingFaq } from "./billing-faq";
import { PlanCheckout } from "./plan-checkout";
import { PlanPicker } from "./plan-picker";
import { heroLeads, SubscriptionHero } from "./subscription-hero";

const RETURN_MESSAGES = {
  sucesso: "Pagamento enviado. Seu plano aparece aqui em alguns segundos.",
  troca: "Pagamento da diferença enviado. O novo plano aparece aqui em alguns segundos.",
  cancelado: "Você saiu do pagamento. Nada mudou no seu plano.",
} as const;

export function BillingPage({
  returned,
  askCancel = false,
}: {
  returned?: keyof typeof RETURN_MESSAGES | undefined;
  /** Opens the cancellation on arrival ("Só cancelar o plano" in the account deletion). */
  askCancel?: boolean;
}) {
  const data = useBillingData();
  const [checkoutId, setCheckoutId] = useState<BillingPlanId | null>(null);
  const checkoutPlan = data.plans.find((plan) => plan.id === checkoutId) ?? null;
  const choose = (plan: BillingPlan) => setCheckoutId(plan.id);
  const closeCheckout = useCallback(() => setCheckoutId(null), []);
  return (
    <BillingPixProvider onShow={closeCheckout}>
      <div className="mx-auto w-full max-w-6xl space-y-8 pb-16">
        <PageHeader title="Assinatura" description="Seu plano, o uso e a mensalidade." />
        {returned === undefined ? null : (
          <output className="motion-rise block rounded-2xl bg-muted px-4 py-3">
            {RETURN_MESSAGES[returned]}
          </output>
        )}
        {data.lojaProntaExpiresAt ? (
          <p className="motion-rise rounded-2xl bg-muted px-4 py-3">
            O plano Essencial está incluído na sua compra da Loja Pronta enquanto o acesso da compra
            estiver ativo.
          </p>
        ) : null}
        <SubscriptionHero data={data} askCancel={askCancel} onChoose={choose} />
        <PlanPicker data={data} quiet={heroLeads(data)} onChoose={choose} />
        <div className="motion-rise [--enter-delay:280ms]">
          <BillingFaq />
        </div>
        <PlanCheckout data={data} plan={checkoutPlan} onClose={closeCheckout} />
      </div>
    </BillingPixProvider>
  );
}
