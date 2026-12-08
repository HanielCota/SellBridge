import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { AiCostsUnlockForm } from "@/components/admin-ai-costs/ai-costs-unlock-form";
import { ListingAiCosts } from "@/components/admin-ai-costs/listing-ai-costs";
import { AdminPage, AdminPanel } from "@/components/admin-console";
import { AdminRowsSkeleton } from "@/components/admin-console/admin-rows-skeleton";
import { Button } from "@/components/ui/button";
import { AI_COSTS_ACCESS_QUERY_KEY } from "@/features/admin-ai-costs/ai-costs-queries";
import { getAiCostsAccess } from "@/features/admin-ai-costs/listing-ai-costs.functions";

/** AI spending is team-only and money: admins, and only after the tab password. */
export const Route = createFileRoute("/_app/admin/custos-ia")({
  beforeLoad: ({ context }) => {
    if (!hasStaffPermission(context.session.user.role, "settings.manage")) {
      throw redirect({ to: "/admin/chamados" });
    }
  },
  head: () => ({ meta: [{ title: "Custos de IA (equipe) | SellBridge" }] }),
  component: AiCostsPage,
});

function AccessState() {
  const queryClient = useQueryClient();
  const access = useQuery({
    queryKey: AI_COSTS_ACCESS_QUERY_KEY,
    queryFn: () => getAiCostsAccess(),
  });

  if (access.isPending) {
    return (
      <AdminPanel title="Custos de IA por revendedor">
        <AdminRowsSkeleton label="Carregando" rows={2} />
      </AdminPanel>
    );
  }
  if (access.isError) {
    return (
      <AdminPanel title="Custos de IA por revendedor">
        <div className="flex flex-wrap items-center gap-3">
          <output>Não foi possível abrir esta aba.</output>
          <Button variant="outline" size="sm" onClick={() => void access.refetch()}>
            Tentar de novo
          </Button>
        </div>
      </AdminPanel>
    );
  }
  if (!access.data.configured) {
    return (
      <AdminPanel title="Senha ainda não configurada">
        <p>
          Esta aba só abre com senha, e ela ainda não foi cadastrada no site. Peça ao responsável
          pelo site para configurar a senha da aba Custos de IA.
        </p>
      </AdminPanel>
    );
  }
  if (!access.data.unlocked) {
    return (
      <AiCostsUnlockForm
        onUnlocked={() =>
          void queryClient.invalidateQueries({ queryKey: AI_COSTS_ACCESS_QUERY_KEY })
        }
      />
    );
  }
  return <ListingAiCosts />;
}

function AiCostsPage() {
  return (
    <AdminPage
      title="Custos de IA"
      description="Quanto as descrições e fotos feitas com IA custaram, por revendedor."
    >
      <AccessState />
    </AdminPage>
  );
}
