import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { DispatchCutoffCard } from "@/components/admin-settings/dispatch-cutoff-card";
import { ListingAiCosts } from "@/components/admin-settings/listing-ai-costs";
import { ContractSigningCard } from "@/components/admin-settings/contract-signing-card";
import { RequireReceivingAccountCard } from "@/components/admin-settings/require-receiving-account-card";
import { ReceivingRulesCard } from "@/components/admin-settings/receiving-rules-card";
import { ReturnAnswerDaysCard } from "@/components/admin-settings/return-answer-days-card";
import { SignupRulesCard } from "@/components/admin-settings/signup-rules-card";
import { AdminPage, AdminSection, AdminSections } from "@/components/admin-console";
import { dispatchCutoffQueryOptions } from "@/features/dispatch-cutoff/dispatch-cutoff.queries";
import { contractSigningSettingsQueryOptions } from "@/features/contract-signing/contract-signing.queries";
import { receivingRulesQueryOptions } from "@/features/supplier-payments/receiving-rules.queries";
import { prefetchOnServer } from "@/lib/prefetch";

/** Platform-wide values (money): admins only; the rest of the team lands on the inbox. */
export const Route = createFileRoute("/_app/admin/configuracoes")({
  beforeLoad: ({ context }) => {
    if (!hasStaffPermission(context.session.user.role, "settings.manage")) {
      throw redirect({ to: "/admin/chamados" });
    }
  },
  loader: ({ context }) =>
    Promise.all([
      prefetchOnServer(context.queryClient, receivingRulesQueryOptions()),
      prefetchOnServer(context.queryClient, dispatchCutoffQueryOptions()),
      prefetchOnServer(context.queryClient, contractSigningSettingsQueryOptions()),
    ]),
  head: () => ({ meta: [{ title: "Configurações (equipe) | SellBridge" }] }),
  component: SettingsPage,
});

/**
 * Each platform rule in its own panel, saved on its own, grouped by topic: receiving money and
 * approving suppliers, then sign-up and contracts, then the deadlines.
 */
function SettingsPage() {
  return (
    <AdminPage
      title="Configurações"
      description="Gerencie as regras da plataforma e acompanhe os custos de publicação."
    >
      <AdminSections>
        <AdminSection
          title="Recebimento"
          description="Como o dinheiro das vendas chega aos fornecedores e o que a aprovação exige."
        >
          <ReceivingRulesCard />
          <RequireReceivingAccountCard />
        </AdminSection>
        <AdminSection
          title="Cadastro e contratos"
          description="Quem pode se cadastrar como fornecedor e como os contratos são assinados."
        >
          <SignupRulesCard />
          <ContractSigningCard />
        </AdminSection>
        <AdminSection
          title="Prazos"
          description="Os prazos usados quando o marketplace não informa uma data."
        >
          <DispatchCutoffCard />
          <ReturnAnswerDaysCard />
        </AdminSection>
        <AdminSection
          title="Custos de IA"
          description="Quanto as descrições e fotos feitas com IA custaram, por revendedor."
        >
          <ListingAiCosts />
        </AdminSection>
      </AdminSections>
    </AdminPage>
  );
}
