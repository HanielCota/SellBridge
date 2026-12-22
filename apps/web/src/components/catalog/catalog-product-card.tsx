import { CheckCircleIcon, DangerCircleIcon, PaletteIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type {
  SellableCatalogProduct,
  StoreCatalogProduct,
} from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import { Link } from "@tanstack/react-router";
import { SmartDate } from "@/components/data/smart-date";
import { cn } from "@/lib/utils";
import { ACTION_ICONS, TERM_HINTS } from "@/components/icons/action-icons";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import {
  estimateProfit,
  isThinMargin,
  type SaleChannels,
  marginWords,
} from "@/features/listings/profit";
import { useFeeSchedule } from "@/features/reports/fee-schedule.queries";
import { cardView } from "@/features/catalog/model-card";
import { ProductHeatTag } from "./product-heat-tag";
import { ProductStockLine } from "./product-stock-line";
import { ProductVisual } from "./product-visual";
import { SoldOutRibbon } from "./sold-out";

/** " · margem 12%", amber when thin; nothing on a loss, so the card shows only the cost. */
function MarginWords({ margin }: { margin: number | undefined }) {
  const words = margin === undefined ? null : marginWords(margin);
  if (margin === undefined || words === null) {
    return null;
  }
  return (
    <>
      {" · "}
      <span className={cn(isThinMargin(margin) && "text-amber-700 dark:text-amber-500")}>
        {words}
      </span>
    </>
  );
}

/** Suggested price as the headline; cost and the margin it leaves on the store's channel. */
export function PriceLines({
  product,
  soldOut,
  channels,
}: {
  product: SellableCatalogProduct;
  soldOut: boolean;
  channels: SaleChannels;
}) {
  const schedule = useFeeSchedule();
  const margin = estimateProfit(
    product.suggestedPriceCents,
    product,
    schedule,
    channels,
  )?.marginPercent;
  return (
    <div className="mt-auto space-y-0.5 tabular-nums">
      <p
        className={cn(
          "text-lg leading-tight font-semibold tracking-tight",
          soldOut && "text-muted-foreground line-through decoration-destructive",
        )}
      >
        {cardView(product).pricesVary ? (
          <span className="text-sm font-normal text-muted-foreground">a partir de </span>
        ) : null}
        {formatCents(product.suggestedPriceCents)}
        <span className="sr-only"> preço sugerido</span>
      </p>
      <p className="text-sm text-muted-foreground">
        custo {formatCents(product.costCents)}
        <MarginWords margin={margin} />
      </p>
    </div>
  );
}

/** "3 cores · 4 tamanhos": the model card is one product with options, not one colour. */
export function OptionsBadge({ options }: { options: string | null }) {
  if (options === null) {
    return null;
  }
  return (
    <span className="inline-flex w-fit items-center gap-1 rounded-full bg-violet-600/12 px-2 py-0.5 text-xs font-medium text-violet-800 dark:bg-violet-500/15 dark:text-violet-300">
      <Icon icon={PaletteIcon} className="size-3.5 shrink-0" aria-hidden="true" />
      {options}
    </span>
  );
}

function CardBody({
  product,
  channels,
  onOpen,
}: {
  product: StoreCatalogProduct;
  channels: SaleChannels;
  onOpen: () => void;
}) {
  const view = cardView(product);
  const soldOut = view.stock <= 0;
  return (
    <div className="flex flex-1 flex-col gap-3 px-4 pt-4 pb-3">
      <div className="space-y-1">
        <p
          className="truncate text-xs text-muted-foreground"
          title={product.catalogKind === "seller" ? undefined : product.supplierName}
        >
          {product.catalogKind === "seller" ? "Seu produto" : product.supplierName}
        </p>
        <h2
          className={cn(
            "line-clamp-2 text-sm font-medium wrap-anywhere",
            soldOut && "text-muted-foreground",
          )}
        >
          {/* Its tap area covers the whole card (the article is relative): a tap anywhere opens the
              sheet, and the card's own controls sit above it. */}
          <button
            type="button"
            onClick={onOpen}
            className="text-left outline-none after:absolute after:inset-0 after:rounded-3xl after:content-[''] focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
          >
            {view.title}
          </button>
        </h2>
        <OptionsBadge options={view.options} />
        {view.colorNames === null ? null : (
          <p className="line-clamp-1 text-xs text-muted-foreground">{view.colorNames}</p>
        )}
      </div>
      <span className="relative z-10 w-fit">
        <ProductHeatTag unitsSold={product.recentUnitsSold} />
      </span>
      <PriceLines product={product} soldOut={soldOut} channels={channels} />
    </div>
  );
}

const PublishIcon = ACTION_ICONS.publish.icon;

/** Sold out: the reason in red on the white card, then when it was last updated, like the rest. */
function SoldOutLine({ updatedAt }: { updatedAt: Date | undefined }) {
  return (
    <span className="flex flex-col text-xs">
      <span className="font-medium text-destructive">Sem estoque no fornecedor</span>
      {updatedAt === undefined ? null : (
        <span className="text-muted-foreground">
          atualizado <SmartDate date={updatedAt} />
        </span>
      )}
    </span>
  );
}

/**
 * A model card, or one joining loose colours and sizes, opens the window where she picks the
 * colours and sizes of its one listing.
 */
function PublishButton({
  product,
  opening,
  onPublishModel,
}: {
  product: StoreCatalogProduct;
  opening: boolean;
  onPublishModel: () => void;
}) {
  if (product.model !== null || product.looseGroup != null) {
    return (
      <Button variant="secondary" size="sm" disabled={opening} onClick={onPublishModel}>
        <Icon icon={PublishIcon} weight="bold" aria-hidden="true" />
        {opening ? "Abrindo..." : "Publicar"}
      </Button>
    );
  }
  return (
    <Button asChild variant="secondary" size="sm">
      <Link to="/publicacoes/nova" search={{ productId: product.id }}>
        <Icon icon={PublishIcon} weight="bold" aria-hidden="true" />
        Publicar
      </Link>
    </Button>
  );
}

function StockFooter({
  product,
  opening,
  onPublishModel,
}: {
  product: StoreCatalogProduct;
  opening: boolean;
  onPublishModel: () => void;
}) {
  const stock = cardView(product).stock;
  const soldOut = stock <= 0;
  return (
    <div className="relative z-10 mx-4 mb-4 flex flex-wrap items-center justify-between gap-2 self-start border-t border-border pt-3">
      {/* As tall as the publish button, so published cards keep the price row level. */}
      <span className="flex min-h-8 items-center">
        {soldOut ? (
          <SoldOutLine updatedAt={product.stockUpdatedAt} />
        ) : (
          <ProductStockLine stock={stock} updatedAt={product.stockUpdatedAt} />
        )}
      </span>
      {product.published || soldOut ? null : (
        <Hint label={ACTION_ICONS.publish.hint} openOnTap={false}>
          <PublishButton product={product} opening={opening} onPublishModel={onPublishModel} />
        </Hint>
      )}
    </div>
  );
}

/** Marks a product already on sale; its legend says so for whoever does not read the badge. */
function PublishedBadge() {
  return (
    <Hint label={TERM_HINTS.published}>
      <span
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the badge's legend must be reachable by keyboard too
        tabIndex={0}
        className="absolute top-3 left-3 z-10 inline-flex items-center gap-1 rounded-full bg-background px-2 py-1 text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Icon icon={CheckCircleIcon} className="size-3.5 text-brand-text" aria-hidden="true" />
        Publicado
      </span>
    </Hint>
  );
}

/** Marks a product whose every publication the marketplace refused: it is not on sale. */
function RefusedBadge() {
  return (
    <Hint label={TERM_HINTS.publishRefused}>
      <span
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the badge's legend must be reachable by keyboard too
        tabIndex={0}
        className="absolute top-3 left-3 z-10 inline-flex items-center gap-1 rounded-full bg-background px-2 py-1 text-xs font-medium text-destructive outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Icon icon={DangerCircleIcon} className="size-3.5" aria-hidden="true" />
        Recusado
      </span>
    </Hint>
  );
}

function PublicationBadge({ product }: { product: StoreCatalogProduct }) {
  if (product.published && product.publishRefused === true) {
    return <RefusedBadge />;
  }
  if (product.published) {
    return <PublishedBadge />;
  }
  return null;
}

/** One card of the catalog: a product, or the whole model its colours and sizes make. */
export function CatalogProductCard({
  product,
  channels,
  opening,
  onOpen,
  onPublishModel,
}: {
  product: StoreCatalogProduct;
  /** The channels of the store the catalog is for: the margin is the one they leave. */
  channels: SaleChannels;
  /** Opens the product sheet: a tap anywhere on the card outside its own controls. */
  onOpen: () => void;
  /** Its colours and sizes are loading for the publish window. */
  opening: boolean;
  /** Opens the publish window with every colour and size of the card. */
  onPublishModel: () => void;
}) {
  const view = cardView(product);
  const soldOut = view.stock <= 0;
  return (
    // Two rows shared with the other cards of the grid row (the list item is a subgrid too), so
    // the stock footer starts at the same height and has the same size in every card.
    <article className="surface-card relative row-span-2 grid grid-cols-1 grid-rows-subgrid gap-y-0 overflow-hidden rounded-3xl bg-card">
      <div className="flex flex-col">
        {/* Square, like the supplier's photos: the whole product shows, handles and soles included. */}
        <ProductVisual
          imageUrl={view.imageUrl}
          title={view.title}
          categoryName={product.categoryName}
          soldOut={soldOut}
          className="aspect-square"
        />
        <CardBody product={product} channels={channels} onOpen={onOpen} />
      </div>
      {soldOut ? <SoldOutRibbon /> : null}
      <PublicationBadge product={product} />
      <StockFooter product={product} opening={opening} onPublishModel={onPublishModel} />
    </article>
  );
}
