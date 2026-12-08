import type { StoreStatus } from "@sellbridge/shared/schemas";
import type { InfiniteData, UseInfiniteQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AdminStatus } from "@/components/admin-console";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { ShopIcon } from "@/components/icons/solar";
import { MarketplaceMark } from "@/components/stores/marketplace-mark";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { storeConnectionState, storeNoticeState } from "@/features/admin/connections";
import { errorMessage } from "@/lib/errors";
import { ConnectionMoment } from "./connections-moment";

export interface StoreConnectionRow {
  id: string;
  marketplace: string;
  marketplaceLabel: string;
  shopName: string;
  status: StoreStatus;
  lastError: string | null;
  lastSyncedAt: Date | null;
  lastWebhookAt: Date | null;
  lastOrderAt: Date | null;
  lastOrderWithoutNoticeAt: Date | null;
  customerName: string;
  customerUserId: string | null;
}

interface StoreConnectionPage {
  items: StoreConnectionRow[];
  nextCursor: string | null;
}

type StoreConnectionQuery = UseInfiniteQueryResult<InfiniteData<StoreConnectionPage>>;

function CustomerLink({ store }: { store: StoreConnectionRow }) {
  if (store.customerUserId === null) {
    return <span>{store.customerName}</span>;
  }
  return (
    <Link
      to="/admin/clientes/$userId"
      params={{ userId: store.customerUserId }}
      className="font-medium text-foreground underline underline-offset-2"
    >
      {store.customerName}
    </Link>
  );
}

/** A store that never sold has had nothing to be told about: that is not a missing notice. */
function NoticeMoment({ store }: { store: StoreConnectionRow }) {
  const notice = storeNoticeState(store);
  if (notice.kind === "no_sales") {
    return <span className="text-muted-foreground">nenhuma venda ainda</span>;
  }
  if (notice.kind === "notice") {
    return <ConnectionMoment date={notice.at} never="" />;
  }
  if (notice.kind === "missed") {
    return <ConnectionMoment date={notice.lastNoticeAt} never="nenhum até agora" />;
  }
  return <span className="text-muted-foreground">ainda não chegou</span>;
}

function MissedNotice({ store }: { store: StoreConnectionRow }) {
  const notice = storeNoticeState(store);
  if (notice.kind !== "missed") {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-footnote">
      <AdminStatus tone="warning" label="Venda sem aviso" />
      <span>
        Uma venda entrou em <ConnectionMoment date={notice.at} never="" /> pela conferência
        automática, sem o aviso do marketplace.
      </span>
    </div>
  );
}

function StoreLine({ store }: { store: StoreConnectionRow }) {
  const state = storeConnectionState(store);
  const reason = store.lastError?.trim() ?? "";
  return (
    <li className="flex gap-3 px-3 py-3 sm:px-5 sm:py-4">
      <MarketplaceMark marketplace={store.marketplace} className="size-9 rounded-xl" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="min-w-0 truncate text-sm font-medium">{store.shopName}</p>
          <AdminStatus tone={state.tone} label={state.label} />
        </div>
        <p className="text-footnote text-muted-foreground">
          {store.marketplaceLabel} · Cliente: <CustomerLink store={store} />
        </p>
        {reason === "" || !state.problem ? null : (
          <p className="text-footnote break-words text-destructive">Último erro: {reason}</p>
        )}
        <dl className="grid gap-x-6 gap-y-0.5 text-footnote sm:grid-cols-2">
          <div className="flex flex-wrap gap-x-1">
            <dt className="text-muted-foreground">Sincronizou:</dt>
            <dd>
              <ConnectionMoment date={store.lastSyncedAt} never="ainda não" />
            </dd>
          </div>
          <div className="flex flex-wrap gap-x-1">
            <dt className="text-muted-foreground">Último aviso do marketplace:</dt>
            <dd>
              <NoticeMoment store={store} />
            </dd>
          </div>
        </dl>
        <MissedNotice store={store} />
      </div>
    </li>
  );
}

function ListSkeleton() {
  return (
    <output className="block space-y-3 p-5" aria-label="Carregando lojas">
      {["a", "b", "c", "d"].map((key) => (
        <Skeleton key={key} className="h-16" />
      ))}
    </output>
  );
}

function NoStores({ filtered, onClearFilters }: { filtered: boolean; onClearFilters: () => void }) {
  if (filtered) {
    return (
      <EmptyState
        bare
        icon={ShopIcon}
        title="Nenhuma loja com este filtro"
        description="Nenhuma loja com problema neste marketplace agora."
        action={
          <Button variant="secondary" onClick={onClearFilters}>
            Mostrar todas as lojas
          </Button>
        }
      />
    );
  }
  return (
    <EmptyState
      bare
      icon={ShopIcon}
      title="Nenhuma loja conectada"
      description="Quando um cliente conectar uma loja de marketplace, ela aparece aqui."
    />
  );
}

/** Every customer's stores, problems first; read-only, each row opens its customer. */
export function ConnectionsStoreList({
  query,
  filtered,
  onClearFilters,
}: {
  query: StoreConnectionQuery;
  filtered: boolean;
  onClearFilters: () => void;
}) {
  if (query.isPending) {
    return <ListSkeleton />;
  }
  if (query.isError) {
    return (
      <div className="p-4">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const stores = query.data.pages.flatMap((page) => page.items);
  if (stores.length === 0) {
    return <NoStores filtered={filtered} onClearFilters={onClearFilters} />;
  }
  return (
    <div>
      <ul className="divide-y divide-border">
        {stores.map((store) => (
          <StoreLine key={store.id} store={store} />
        ))}
      </ul>
      {query.hasNextPage ? (
        <div className="flex justify-center border-t border-border p-3">
          <Button
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? "Carregando…" : "Mostrar mais lojas"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
