import { MARKETPLACES } from "@sellbridge/shared/schemas";
import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useId } from "react";
import { AdminPage, AdminPanel, AdminStatus } from "@/components/admin-console";
import { PlatformConnectionCard } from "@/components/admin/connections-platform-card";
import { ConnectionsStoreList } from "@/components/admin/connections-store-list";
import { ChoiceChips } from "@/components/data/choice-chips";
import { ErrorState } from "@/components/feedback/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { connectionsSearchSchema, type ConnectionsSearch } from "@/features/admin/connections";
import {
  platformConnectionsQueryOptions,
  storeConnectionProblemCountQueryOptions,
  storeConnectionsQueryOptions,
} from "@/features/admin/connections.queries";
import { errorMessage } from "@/lib/errors";

export const Route = createFileRoute("/_app/admin/conexoes")({
  beforeLoad: ({ context }) => {
    if (!hasStaffPermission(context.session.user.role, "audit.view")) {
      throw redirect({ to: "/admin/chamados" });
    }
  },
  validateSearch: connectionsSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: async ({ context, deps: search }) => {
    if (import.meta.env.SSR) {
      await Promise.all([
        context.queryClient.prefetchQuery(platformConnectionsQueryOptions()),
        context.queryClient.prefetchInfiniteQuery(storeConnectionsQueryOptions(search)),
      ]);
    }
  },
  head: () => ({ meta: [{ title: "Conexões (equipe) | SellBridge" }] }),
  component: ConnectionsPage,
});

const ALL_MARKETPLACES = "all";
type MarketplaceChoice = (typeof MARKETPLACES)[number] | typeof ALL_MARKETPLACES;

const MARKETPLACE_CHOICES: readonly MarketplaceChoice[] = [
  ALL_MARKETPLACES,
  "shopee",
  "mercado_livre",
  "tiktok_shop",
];

const MARKETPLACE_CHOICE_LABELS: Record<MarketplaceChoice, string> = {
  all: "Todas",
  shopee: "Shopee",
  mercado_livre: "Mercado Livre",
  tiktok_shop: "TikTok Shop",
};

const count = new Intl.NumberFormat("pt-BR");

function useUpdateSearch() {
  const navigate = useNavigate({ from: Route.fullPath });
  return (patch: Partial<ConnectionsSearch>) =>
    void navigate({
      search: (previous) => ({ ...previous, ...patch }),
      replace: true,
      resetScroll: false,
    });
}

function PlatformCards() {
  const query = useQuery(platformConnectionsQueryOptions());
  if (query.isPending) {
    return (
      <output className="grid gap-4 xl:grid-cols-2" aria-label="Carregando conexões">
        <Skeleton className="h-72" />
        <Skeleton className="h-72" />
      </output>
    );
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      {query.data.map((platform) => (
        <PlatformConnectionCard key={platform.marketplace} platform={platform} />
      ))}
    </div>
  );
}

/** How many stores need the team in the chosen marketplace, beside the switch that lists them. */
function ProblemCount({ marketplace }: { marketplace: ConnectionsSearch["marketplace"] }) {
  const query = useQuery(storeConnectionProblemCountQueryOptions(marketplace));
  const total = query.data;
  if (total === undefined) {
    return <Skeleton className="h-6 w-40" />;
  }
  if (total === 0) {
    return <AdminStatus tone="success" label="Nenhuma loja com problema" />;
  }
  const label = total === 1 ? "1 loja com problema" : `${count.format(total)} lojas com problema`;
  return <AdminStatus tone="danger" label={label} />;
}

function ProblemsSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const switchId = useId();
  return (
    <div className="flex min-h-11 items-center gap-3">
      <Switch id={switchId} checked={checked} onCheckedChange={onChange} />
      <label htmlFor={switchId} className="text-sm font-medium">
        Só com problema
      </label>
    </div>
  );
}

function ConnectionsPage() {
  const search = Route.useSearch();
  const updateSearch = useUpdateSearch();
  const query = useInfiniteQuery(storeConnectionsQueryOptions(search));
  return (
    <AdminPage
      title="Conexões"
      description="Se o SellBridge está conseguindo falar com a Shopee e o Mercado Livre, e as lojas de cada cliente."
    >
      <PlatformCards />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ChoiceChips
          legend="Filtrar lojas por marketplace"
          options={MARKETPLACE_CHOICES}
          labels={MARKETPLACE_CHOICE_LABELS}
          value={search.marketplace ?? ALL_MARKETPLACES}
          onChange={(choice) =>
            updateSearch({ marketplace: choice === ALL_MARKETPLACES ? undefined : choice })
          }
        />
        <div className="flex flex-wrap items-center gap-3">
          <ProblemCount marketplace={search.marketplace} />
          <ProblemsSwitch
            checked={search.problems}
            onChange={(problems) => updateSearch({ problems })}
          />
        </div>
      </div>
      <AdminPanel title="Lojas dos clientes" flush>
        <ConnectionsStoreList
          query={query}
          filtered={search.problems}
          onClearFilters={() => updateSearch({ problems: false })}
        />
      </AdminPanel>
    </AdminPage>
  );
}
