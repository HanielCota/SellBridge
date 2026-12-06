import { AltArrowRightIcon } from "@/components/icons/solar";
import type { StoreCatalogProduct } from "@sellbridge/database/repositories";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { formatCents } from "@sellbridge/shared/money";
import { ProductVisual } from "@/components/catalog/product-visual";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Icon } from "@/components/icons/icon";
import { Button, buttonVariants } from "@/components/ui/button";
import { sellableCatalogQueryOptions } from "@/features/catalog/catalog.queries";
import { unitsSoldText } from "@/features/catalog/product-heat-text";
import {
  PRODUCTS_TO_PUBLISH_SEARCH,
  productsToPublish,
} from "@/features/overview/products-to-publish";
import { cn } from "@/lib/utils";

const PublishIcon = ACTION_ICONS.publish.icon;

function SuggestedProductItem({ product }: { product: StoreCatalogProduct }) {
  return (
    <li className="flex flex-col gap-3 rounded-2xl p-3 ring-1 ring-border ring-inset">
      <div className="flex items-start gap-3">
        <ProductVisual
          imageUrl={product.imageUrl}
          title={product.title}
          categoryName={product.categoryName}
          compact
          className="size-14 shrink-0 rounded-xl"
        />
        <div className="min-w-0 space-y-0.5">
          <p className="line-clamp-2 text-sm font-medium wrap-anywhere">{product.title}</p>
          <p className="text-footnote text-muted-foreground tabular-nums">
            {unitsSoldText(product.recentUnitsSold)}
          </p>
        </div>
      </div>
      <div className="mt-auto flex items-end justify-between gap-2">
        <p className="min-w-0 tabular-nums">
          <span className="block text-sm font-semibold">
            {formatCents(product.suggestedPriceCents)}
            <span className="sr-only"> preço sugerido</span>
          </span>
          <span className="block text-footnote text-muted-foreground">
            custo {formatCents(product.costCents)}
          </span>
        </p>
        <Button asChild variant="secondary" size="sm" className="shrink-0">
          <Link
            to="/publicacoes/nova"
            search={{ productId: product.id }}
            aria-label={`Publicar ${product.title}`}
          >
            <Icon icon={PublishIcon} weight="bold" aria-hidden="true" />
            Publicar
          </Link>
        </Button>
      </div>
    </li>
  );
}

/**
 * Best sellers of the reseller's suppliers that it does not list yet, each a click from the
 * publish page. Hidden while loading, on failure and when there is nothing to suggest.
 */
export function ProductsToPublishCard() {
  const query = useQuery(sellableCatalogQueryOptions(PRODUCTS_TO_PUBLISH_SEARCH));
  const products = productsToPublish(query.data?.products.items ?? []);
  if (products.length === 0) {
    return null;
  }
  return (
    <section
      aria-labelledby="products-to-publish-title"
      className="surface-card flex flex-col rounded-3xl bg-card"
    >
      <div className="flex items-start justify-between gap-3 px-5 pt-5 sm:px-6">
        <div className="min-w-0 space-y-0.5">
          <h2 id="products-to-publish-title" className="text-subhead font-semibold tracking-tight">
            Vendem bem e você ainda não publicou
          </h2>
          <p className="text-footnote text-pretty text-muted-foreground">
            Os mais vendidos no SellBridge que ainda não estão nas suas lojas.
          </p>
        </div>
        <Link
          to="/catalogo"
          search={{ unpublished: true }}
          className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-me-2 shrink-0")}
        >
          Ver mais
          <Icon icon={AltArrowRightIcon} className="overview-nudge size-3.5" aria-hidden="true" />
        </Link>
      </div>
      <ul className="grid gap-3 px-5 pt-4 pb-5 sm:grid-cols-2 sm:px-6 sm:pb-6 xl:grid-cols-4">
        {products.map((product) => (
          <SuggestedProductItem key={product.id} product={product} />
        ))}
      </ul>
    </section>
  );
}
