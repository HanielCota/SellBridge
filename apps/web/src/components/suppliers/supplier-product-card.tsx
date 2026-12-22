import { Icon } from "@/components/icons/icon";
import { formatCents } from "@sellbridge/shared/money";
import { Link } from "@tanstack/react-router";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import type { getSupplierCatalog } from "@/features/suppliers/suppliers.functions";
import { cardView } from "@/features/catalog/model-card";
import { OptionsBadge } from "@/components/catalog/catalog-product-card";
import { ProductStockLine } from "@/components/catalog/product-stock-line";
import { ProductVisual } from "@/components/catalog/product-visual";

const PublishIcon = ACTION_ICONS.publish.icon;

export type SupplierCatalogProduct = Awaited<
  ReturnType<typeof getSupplierCatalog>
>["products"]["items"][number];

/**
 * Cost and suggested price, each whole on one line: on a phone's narrow card "R$ 119,90" broke
 * in two. When both do not fit side by side, the suggested price wraps below the cost.
 */
function ProductPrices({
  costCents,
  suggestedPriceCents,
  pricesVary,
}: {
  costCents: number;
  suggestedPriceCents: number;
  pricesVary: boolean;
}) {
  return (
    <dl className="mt-auto flex flex-wrap justify-between gap-x-3 gap-y-1 text-sm">
      <div className="space-y-0.5">
        <dt className="text-xs text-muted-foreground">Custo</dt>
        <dd className="font-semibold whitespace-nowrap tabular-nums">
          {pricesVary ? (
            <span className="text-xs font-normal text-muted-foreground">a partir de </span>
          ) : null}
          {formatCents(costCents)}
        </dd>
      </div>
      <div className="ml-auto space-y-0.5 text-right">
        <dt className="text-xs text-muted-foreground">Preço sugerido</dt>
        <dd className="whitespace-nowrap tabular-nums">{formatCents(suggestedPriceCents)}</dd>
      </div>
    </dl>
  );
}

/** "Acessórios · código 005-BOL": a card of several products shows no one code. */
function cardCaption(categoryName: string | null, sku: string | null): string {
  const parts = [categoryName, sku === null ? null : `código ${sku}`];
  return parts.filter((part) => part !== null && part !== "").join(" · ");
}

/**
 * A model card, or one joining loose colours and sizes, opens the window where she picks the
 * colours and sizes of its one listing, as in the Catálogo; a single product opens its own form.
 */
function PublishButton({
  product,
  opening,
  onPublishModel,
}: {
  product: SupplierCatalogProduct;
  opening: boolean;
  onPublishModel: () => void;
}) {
  if (product.model !== null || product.looseGroup != null) {
    return (
      <Hint label={ACTION_ICONS.publish.hint} openOnTap={false}>
        <Button size="sm" variant="secondary" disabled={opening} onClick={onPublishModel}>
          <Icon icon={PublishIcon} weight="bold" aria-hidden="true" />
          {opening ? "Abrindo..." : "Publicar"}
        </Button>
      </Hint>
    );
  }
  return (
    <Hint label={ACTION_ICONS.publish.hint} openOnTap={false}>
      <Button asChild size="sm" variant="secondary">
        <Link to="/publicacoes/nova" search={{ productId: product.id }}>
          <Icon icon={PublishIcon} weight="bold" aria-hidden="true" />
          Publicar
        </Link>
      </Button>
    </Hint>
  );
}

function CardFooter({
  product,
  stock,
  canPublish,
  opening,
  onPublishModel,
}: {
  product: SupplierCatalogProduct;
  stock: number;
  canPublish: boolean;
  opening: boolean;
  onPublishModel: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
      {/* As tall as the publish button, so sold-out cards keep the price row level. */}
      <span className="flex min-h-8 items-center">
        <ProductStockLine stock={stock} updatedAt={product.stockUpdatedAt} />
      </span>
      {canPublish && stock > 0 ? (
        <span className="relative z-10">
          <PublishButton product={product} opening={opening} onPublishModel={onPublishModel} />
        </span>
      ) : null}
    </div>
  );
}

/**
 * One card of a supplier's catalog: a product, or the whole model its colours and sizes make
 * (grouped like the Catálogo), with cost against suggested price and a publish shortcut. A click
 * anywhere else on it opens the product window.
 */
export function SupplierProductCard({
  product,
  canPublish,
  opening,
  onOpen,
  onPublishModel,
}: {
  readonly product: SupplierCatalogProduct;
  /** A store of the account sells this supplier; otherwise the card has no publish button. */
  readonly canPublish: boolean;
  /** Its colours and sizes are loading for the publish window. */
  readonly opening: boolean;
  /** Opens the product window. */
  readonly onOpen: () => void;
  /** Opens the publish window with every colour and size of the card. */
  readonly onPublishModel: () => void;
}) {
  const view = cardView(product);
  return (
    <article className="surface-card relative flex h-full flex-col overflow-hidden rounded-3xl bg-card">
      <ProductVisual
        imageUrl={view.imageUrl}
        title={view.title}
        categoryName={product.categoryName}
        className="aspect-[16/10]"
      />
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="space-y-1">
          <p className="truncate text-xs text-muted-foreground">
            {cardCaption(product.categoryName, view.options === null ? product.sku : null)}
          </p>
          <h2 className="text-sm font-medium wrap-anywhere">
            {/* Its click area covers the whole card, as in the Catálogo; Publicar sits above it. */}
            <button
              type="button"
              onClick={onOpen}
              className="text-left outline-none after:absolute after:inset-0 after:rounded-3xl after:content-[''] focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
            >
              {/* On the text itself: a clamp around a button cuts nothing. */}
              <span className="line-clamp-2">{view.title}</span>
            </button>
          </h2>
          <OptionsBadge options={view.options} />
          {view.colorNames === null ? null : (
            <p className="line-clamp-1 text-xs text-muted-foreground">{view.colorNames}</p>
          )}
        </div>
        <ProductPrices
          costCents={product.costCents}
          suggestedPriceCents={product.suggestedPriceCents}
          pricesVary={view.pricesVary}
        />
        <CardFooter
          product={product}
          stock={view.stock}
          canPublish={canPublish}
          opening={opening}
          onPublishModel={onPublishModel}
        />
      </div>
    </article>
  );
}
