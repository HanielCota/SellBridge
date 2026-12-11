import { RefreshIcon } from "@/components/icons/solar";
import { Link } from "@tanstack/react-router";
import { blocksPublishing } from "@sellbridge/shared/buyer-address";
import { storeHealth } from "@sellbridge/shared/store-attention";
import { Icon } from "@/components/icons/icon";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Button } from "@/components/ui/button";
import { sortStoresByUrgency, type StoreWithActivity } from "@/features/stores/store-card-state";
import { formatAbsoluteTime, formatRelativeTime } from "@/lib/relative-time";
import { MarketplaceMark } from "./marketplace-mark";
import { StoreBuyerAddressNotice } from "./store-buyer-address";
import { StorePickupAddressNotice } from "./store-pickup-address";
import {
  ListingAlerts,
  StoreFigures,
  StoreIssue,
  StoreSuppliers,
  type StoreSupplierLabel,
} from "./store-card-parts";
import { StoreMenu, type StoreRowActions } from "./store-menu";
import { StoreStatusChip } from "./store-status-badge";

export type { StoreSupplierLabel } from "./store-card-parts";

const PublishIcon = ACTION_ICONS.publish.icon;

function RelativeTime({ date }: { date: Date }) {
  return (
    <time dateTime={date.toISOString()} title={formatAbsoluteTime(date)} suppressHydrationWarning>
      {formatRelativeTime(date)}
    </time>
  );
}

/** The marketplace, with since when the store is connected one hover away. */
function StoreSubtitle({
  store,
  marketplaceLabel,
}: {
  store: StoreWithActivity;
  marketplaceLabel: string;
}) {
  return (
    <p
      className="min-w-0 truncate text-footnote text-muted-foreground"
      title={`Conectada em ${formatAbsoluteTime(store.connectedAt)}`}
      suppressHydrationWarning
    >
      {marketplaceLabel}
    </p>
  );
}

function StoreCardHeader({
  store,
  marketplaceLabel,
  actions,
}: {
  store: StoreWithActivity;
  marketplaceLabel: string;
  actions: StoreRowActions;
}) {
  return (
    <header className="flex items-start gap-3.5">
      <MarketplaceMark marketplace={store.marketplace} className="size-12 rounded-2xl" />
      <div className="min-w-0 flex-1 space-y-1.5 pt-0.5">
        <h3 className="section-title truncate" title={store.shopName}>
          {store.shopName}
        </h3>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <StoreStatusChip status={storeHealth(store)} />
          <StoreSubtitle store={store} marketplaceLabel={marketplaceLabel} />
        </div>
      </div>
      <StoreMenu
        store={store}
        storeName={store.shopName}
        marketplaceLabel={marketplaceLabel}
        actions={actions}
      />
    </header>
  );
}

/** When stock and price last reached the marketplace, the store's pulse. */
function LastSync({ date }: { date: Date | null }) {
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-footnote text-muted-foreground">
      <Icon icon={RefreshIcon} className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="sm:truncate">
        {date === null ? (
          "Estoque e preço ainda não atualizados"
        ) : (
          <>
            Estoque e preço atualizados <RelativeTime date={date} />
          </>
        )}
      </span>
    </p>
  );
}

/** Publishing is open while the store syncs and its purchase address lets it. */
function PublishLink({ store }: { store: StoreWithActivity }) {
  if (store.status !== "connected" || blocksPublishing(store.buyerAddress)) {
    return null;
  }
  return (
    <Button asChild variant="outline" size="sm" className="shrink-0">
      {/* The catalog opens on this store, so only its suppliers' products can be published. */}
      <Link
        to="/catalogo"
        search={{ store: store.id }}
        aria-label={`Nova publicação em ${store.shopName}`}
      >
        <Icon icon={PublishIcon} weight="bold" aria-hidden="true" />
        Nova publicação
      </Link>
    </Button>
  );
}

function StoreCardFooter({ store }: { store: StoreWithActivity }) {
  return (
    <footer className="mt-auto flex min-h-14 items-center justify-between gap-3 border-t border-border px-5 py-2.5">
      <LastSync date={store.activity.lastSyncedAt} />
      <PublishLink store={store} />
    </footer>
  );
}

function StoreCard({
  store,
  marketplaceLabel,
  suppliers,
  actions,
}: {
  store: StoreWithActivity;
  marketplaceLabel: string;
  suppliers: readonly StoreSupplierLabel[];
  actions: StoreRowActions;
}) {
  return (
    <li className="surface-card flex min-w-0 flex-col rounded-3xl bg-card">
      <div className="flex flex-col gap-4 p-5">
        <StoreCardHeader store={store} marketplaceLabel={marketplaceLabel} actions={actions} />
        <StoreIssue store={store} />
        <StoreFigures store={store} />
        <ListingAlerts store={store} />
        <StoreSuppliers suppliers={suppliers} onManageSuppliers={actions.onManageSuppliers} />
        <StoreBuyerAddressNotice store={store} storeName={store.shopName} />
        <StorePickupAddressNotice store={store} />
      </div>
      <StoreCardFooter store={store} />
    </li>
  );
}

/** The suppliers the card names, oldest first; ids not loaded yet are left out. */
function storeSuppliersOf(
  store: StoreWithActivity,
  suppliers: ReadonlyMap<string, StoreSupplierLabel>,
): StoreSupplierLabel[] {
  return store.supplierIds.flatMap((supplierId) => {
    const supplier = suppliers.get(supplierId);
    return supplier === undefined ? [] : [supplier];
  });
}

export interface StoreGridProps {
  stores: readonly StoreWithActivity[];
  labels: ReadonlyMap<string, string>;
  suppliers: ReadonlyMap<string, StoreSupplierLabel>;
  onDisconnect: (store: StoreWithActivity) => void;
  onManageSuppliers: (store: StoreWithActivity) => void;
}

/** Every store as a card, what needs the reseller first. */
export function StoreGrid({
  stores,
  labels,
  suppliers,
  onDisconnect,
  onManageSuppliers,
}: StoreGridProps) {
  return (
    <ul className="motion-grid grid gap-4 [--enter-delay:80ms] lg:grid-cols-2">
      {sortStoresByUrgency(stores).map((store) => (
        <StoreCard
          key={store.id}
          store={store}
          marketplaceLabel={labels.get(store.marketplace) ?? store.marketplace}
          suppliers={storeSuppliersOf(store, suppliers)}
          actions={{
            onDisconnect: () => onDisconnect(store),
            onManageSuppliers: () => onManageSuppliers(store),
          }}
        />
      ))}
    </ul>
  );
}
