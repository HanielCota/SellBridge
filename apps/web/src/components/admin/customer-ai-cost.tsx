import { useQuery } from "@tanstack/react-query";
import { AdminFacts, AdminPanel } from "@/components/admin-console";
import { Skeleton } from "@/components/ui/skeleton";
import { formatAiCost } from "@/features/admin-settings/listing-ai-cost-format";
import { getCustomerListingAiCost } from "@/features/admin-settings/listing-ai-costs.functions";
import { errorMessage } from "@/lib/errors";

type ResellerAiCost = NonNullable<Awaited<ReturnType<typeof getCustomerListingAiCost>>["cost"]>;

const number = new Intl.NumberFormat("pt-BR");

function CostFacts({ cost }: { cost: ResellerAiCost }) {
  const measured = cost.measuredRequests > 0;
  const total = cost.descriptionCostUsdNanos + cost.imageCostUsdNanos;
  return (
    <AdminFacts
      facts={[
        { key: "total", label: "Total", value: formatAiCost(total, measured) },
        {
          key: "description",
          label: "Descrições",
          value: formatAiCost(cost.descriptionCostUsdNanos, measured),
        },
        { key: "photo", label: "Fotos", value: formatAiCost(cost.imageCostUsdNanos, measured) },
        { key: "products", label: "Produtos", value: number.format(cost.products) },
      ]}
      columns={2}
    />
  );
}

/**
 * What this reseller's AI descriptions and photos cost in the last 30 days, for the admin.
 * Hidden for an account with no reseller profile.
 */
export function CustomerAiCost({ userId }: { userId: string }) {
  const query = useQuery({
    queryKey: ["admin", "listing-ai-costs", userId],
    queryFn: () => getCustomerListingAiCost({ data: { userId } }),
  });
  if (query.data?.hasReseller === false) {
    return null;
  }
  return (
    <AdminPanel title="Custo de IA" description="Estimativa em dólar dos últimos 30 dias.">
      {query.isPending ? <Skeleton className="h-16" aria-label="Carregando custo de IA" /> : null}
      {query.isError ? (
        <p className="text-sm text-muted-foreground">{errorMessage(query.error)}</p>
      ) : null}
      {query.data?.hasReseller === true && query.data.cost === null ? (
        <p className="text-sm text-muted-foreground">Não usou IA nos últimos 30 dias.</p>
      ) : null}
      {query.data === undefined || query.data.cost === null ? null : (
        <CostFacts cost={query.data.cost} />
      )}
    </AdminPanel>
  );
}
