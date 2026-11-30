import { createFileRoute } from "@tanstack/react-router";
import { ApiKeysSection } from "@/components/integrations/api-keys-section";
import {
  DeveloperArea,
  IntegrationsLayout,
  IntegrationsLockNotice,
} from "@/components/integrations/integrations-layout";
import { IntegrationsLockContext } from "@/components/integrations/integrations-lock";
import { ResellerBlingSection } from "@/components/integrations/reseller-bling-section";
import { WebhooksSection } from "@/components/integrations/webhooks-section";
import { apiKeysQueryOptions } from "@/features/public-api/api-keys.queries";
import { resellerBlingOutcomeSearch } from "@/features/reseller-bling/reseller-bling-connection";
import { resellerBlingQueryOptions } from "@/features/reseller-bling/reseller-bling.queries";
import { webhookEndpointsQueryOptions } from "@/features/public-api/webhooks.queries";
import { prefetchOnServer } from "@/lib/prefetch";
import { SectionBoundary } from "@/components/feedback/section-boundary";

export const Route = createFileRoute("/_app/integracoes")({
  validateSearch: resellerBlingOutcomeSearch,
  loader: ({ context }) =>
    Promise.all([
      prefetchOnServer(context.queryClient, resellerBlingQueryOptions()),
      prefetchOnServer(context.queryClient, apiKeysQueryOptions()),
      prefetchOnServer(context.queryClient, webhookEndpointsQueryOptions()),
    ]),
  head: () => ({ meta: [{ title: "Integrações | SellBridge" }] }),
  component: IntegrationsPage,
});

function IntegrationsPage() {
  const { session } = Route.useRouteContext();
  const { bling } = Route.useSearch();
  const isImpersonating = session.impersonatedBy !== null;
  return (
    <IntegrationsLockContext value={isImpersonating}>
      <IntegrationsLayout>
        {isImpersonating ? <IntegrationsLockNotice /> : null}
        <SectionBoundary section="bling">
          <ResellerBlingSection outcome={bling} />
        </SectionBoundary>
        <DeveloperArea>
          <SectionBoundary section="api-keys">
            <ApiKeysSection />
          </SectionBoundary>
          <SectionBoundary section="webhooks">
            <WebhooksSection />
          </SectionBoundary>
        </DeveloperArea>
      </IntegrationsLayout>
    </IntegrationsLockContext>
  );
}
