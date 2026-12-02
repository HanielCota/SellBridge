import { createFileRoute } from "@tanstack/react-router";
import { Suspense } from "react";
import { BillingPage } from "@/components/billing/billing-page";
import { BillingSkeleton } from "@/components/billing/billing-skeleton";
import { billingQueryOptions } from "@/features/billing/billing.queries";
import { subscriptionSearchSchema } from "@/features/billing/billing-search";
import { prefetchOnServer } from "@/lib/prefetch";
export const Route = createFileRoute("/_app/assinatura")({
  validateSearch: subscriptionSearchSchema,
  loader: ({ context }) => prefetchOnServer(context.queryClient, billingQueryOptions()),
  head: () => ({ meta: [{ title: "Assinatura | SellBridge" }] }),
  component: SubscriptionPage,
});
function SubscriptionPage() {
  const { retorno, cancelar } = Route.useSearch();
  return (
    <Suspense fallback={<BillingSkeleton />}>
      <BillingPage returned={retorno} askCancel={cancelar === "1"} />
    </Suspense>
  );
}
