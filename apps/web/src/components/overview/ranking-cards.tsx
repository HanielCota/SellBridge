import { AltArrowRightIcon } from "@/components/icons/solar";
import type { ReactNode } from "react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { formatCents } from "@sellbridge/shared/money";
import { Icon } from "@/components/icons/icon";
import { ProductVisual } from "@/components/catalog/product-visual";
import { MarketplaceMark } from "@/components/stores/marketplace-mark";
import { buttonVariants } from "@/components/ui/button";
import { formatPercent } from "@/lib/percent";
import { cn } from "@/lib/utils";

interface ProductRow {
  title: string;
  units: number;
  revenueCents: number;
  imageUrl: string | null;
  categoryName: string | null;
}

interface StoreRow {
  storeConnectionId: string;
  storeName: string;
  marketplace: string;
  orders: number;
  revenueCents: number;
}

const COUNT = new Intl.NumberFormat("pt-BR");

function RankingCard({
  id,
  title,
  linkLabel,
  to,
  children,
}: {
  id: string;
  title: string;
  linkLabel: string;
  to: NonNullable<LinkProps["to"]>;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="surface-card flex flex-col rounded-3xl bg-card">
      <div className="flex items-center justify-between gap-3 px-5 pt-5 sm:px-6">
        <h2 id={id} className="text-subhead font-semibold tracking-tight">
          {title}
        </h2>
        <Link to={to} className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-me-2")}>
          {linkLabel}
          <Icon icon={AltArrowRightIcon} className="overview-nudge size-3.5" aria-hidden="true" />
        </Link>
      </div>
      {children}
    </section>
  );
}

/** A bar under the row, its share of the leader (products) or of the total (stores). */
function ShareBar({ share }: { share: number }) {
  return (
    <span className="mt-2 block h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
      <span
        className="overview-share-bar block h-full rounded-full bg-brand"
        style={{ width: `${Math.max(2, Math.round(share * 100))}%` }}
      />
    </span>
  );
}

function EmptyRanking({ children }: { children: ReactNode }) {
  return <p className="px-5 pt-3 pb-6 text-footnote text-muted-foreground sm:px-6">{children}</p>;
}

function unitsLabel(units: number): string {
  return units === 1 ? "1 vendido" : `${COUNT.format(units)} vendidos`;
}

export function TopProductsCard({ products }: { products: readonly ProductRow[] }) {
  const leader = products[0]?.revenueCents ?? 0;
  return (
    <RankingCard
      id="top-products-title"
      title="Mais vendidos"
      linkLabel="Ver catálogo"
      to="/catalogo"
    >
      {products.length === 0 ? (
        <EmptyRanking>Nenhum produto vendido no período.</EmptyRanking>
      ) : (
        <ol className="grid gap-0.5 px-2 pt-2 pb-3 sm:px-3">
          {products.map((product) => (
            <li
              key={product.title}
              className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl px-3 py-2.5"
            >
              <ProductVisual
                imageUrl={product.imageUrl}
                title={product.title}
                categoryName={product.categoryName}
                compact
                className="size-10 rounded-xl"
              />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium" title={product.title}>
                  {product.title}
                </p>
                <p className="truncate text-footnote text-muted-foreground tabular-nums">
                  {product.categoryName === null ? "" : `${product.categoryName} · `}
                  {unitsLabel(product.units)}
                </p>
                <ShareBar share={leader > 0 ? product.revenueCents / leader : 0} />
              </div>
              <p className="text-sm font-medium tabular-nums">
                {formatCents(product.revenueCents)}
              </p>
            </li>
          ))}
        </ol>
      )}
    </RankingCard>
  );
}

function ordersLabel(orders: number): string {
  return orders === 1 ? "1 pedido" : `${COUNT.format(orders)} pedidos`;
}

export function StoreSalesCard({ stores }: { stores: readonly StoreRow[] }) {
  const total = stores.reduce((sum, store) => sum + store.revenueCents, 0);
  return (
    <RankingCard id="store-sales-title" title="Por loja" linkLabel="Lojas" to="/lojas">
      {stores.length === 0 ? (
        <EmptyRanking>Nenhuma venda nas lojas no período.</EmptyRanking>
      ) : (
        <ul className="grid gap-0.5 px-2 pt-2 pb-3 sm:px-3">
          {stores.map((store) => {
            const share = total > 0 ? store.revenueCents / total : 0;
            return (
              <li
                key={store.storeConnectionId}
                className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl px-3 py-2.5"
              >
                <MarketplaceMark marketplace={store.marketplace} className="size-10 rounded-xl" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{store.storeName}</p>
                  <p className="text-footnote text-muted-foreground tabular-nums">
                    {ordersLabel(store.orders)}
                  </p>
                  <ShareBar share={share} />
                </div>
                <p className="text-right text-sm font-medium tabular-nums">
                  {formatCents(store.revenueCents)}
                  <span className="block text-footnote font-normal text-muted-foreground">
                    {formatPercent(share)}
                  </span>
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </RankingCard>
  );
}
