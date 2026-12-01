import { CheckCircleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { StoreCatalogProduct } from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import { Link } from "@tanstack/react-router";
import { SmartDate } from "@/components/data/smart-date";
import { cn } from "@/lib/utils";
import { ACTION_ICONS, CONTROL_HINTS, TERM_HINTS } from "@/components/icons/action-icons";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { Checkbox } from "@/components/ui/checkbox";
import {
  estimateProfit,
  isThinMargin,
  type SaleChannels,
  marginWords,
} from "@/features/listings/profit";
import { useFeeSchedule } from "@/features/reports/fee-schedule.queries";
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
function PriceLines({
  product,
  soldOut,
  channels,
}: {
  product: StoreCatalogProduct;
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

function CardBody({ product, channels }: { product: StoreCatalogProduct; channels: SaleChannels }) {
  const soldOut = product.stock <= 0;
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
          {product.title}
        </h2>
      </div>
      <ProductHeatTag unitsSold={product.recentUnitsSold} />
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

function StockFooter({ product }: { product: StoreCatalogProduct }) {
  const soldOut = product.stock <= 0;
  return (
    <div className="mx-4 mb-4 flex flex-wrap items-center justify-between gap-2 self-start border-t border-border pt-3">
      {/* As tall as the publish button, so published cards keep the price row level. */}
      <span className="flex min-h-8 items-center">
        {soldOut ? (
          <SoldOutLine updatedAt={product.stockUpdatedAt} />
        ) : (
          <ProductStockLine stock={product.stock} updatedAt={product.stockUpdatedAt} />
        )}
      </span>
      {product.published || soldOut ? null : (
        <Hint label={ACTION_ICONS.publish.hint} openOnTap={false}>
          <Button asChild variant="secondary" size="sm">
            <Link to="/publicacoes/nova" search={{ productId: product.id }}>
              <Icon icon={PublishIcon} weight="bold" aria-hidden="true" />
              Publicar
            </Link>
          </Button>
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
        className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-full bg-background px-2 py-1 text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Icon icon={CheckCircleIcon} className="size-3.5 text-brand-text" aria-hidden="true" />
        Publicado
      </span>
    </Hint>
  );
}

/** One product of the region catalog; selectable for bulk publishing. */
export function CatalogProductCard({
  product,
  channels,
  selected,
  onSelectedChange,
}: {
  product: StoreCatalogProduct;
  /** The channels of the store the catalog is for: the margin is the one they leave. */
  channels: SaleChannels;
  selected: boolean;
  onSelectedChange: (selected: boolean) => void;
}) {
  const soldOut = product.stock <= 0;
  const canSelect = !soldOut && !product.published;

  /** The whole card toggles selection; its own controls (checkbox, "Publicar") keep their behavior. */
  function handleCardClick(event: React.MouseEvent<HTMLElement>) {
    if (!canSelect) return;
    if (!(event.target instanceof Element)) return;
    // A focusable element in the card (a legend's text) is its own control: tapping it never
    // toggles the card. Ancestors outside it (the focusable <main>) do not count.
    const control = event.target.closest("a, button, input, label, [tabindex]");
    if (control !== null && event.currentTarget.contains(control)) return;
    onSelectedChange(!selected);
  }

  return (
    // Pointer shortcut only; the checkbox stays the keyboard and screen-reader control.
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <article
      onClick={handleCardClick}
      className={cn(
        // Two rows shared with the other cards of the grid row (the list item is a subgrid too), so
        // the stock footer starts at the same height and has the same size in every card.
        "surface-card row-span-2 grid grid-cols-1 grid-rows-subgrid gap-y-0 overflow-hidden rounded-3xl bg-card",
        canSelect && "cursor-pointer",
        selected && "ring-2 ring-brand-mark",
      )}
    >
      <div className="flex flex-col">
        <ProductVisual
          imageUrl={product.imageUrl}
          title={product.title}
          categoryName={product.categoryName}
          soldOut={soldOut}
          className="aspect-[16/10]"
        />
        <CardBody product={product} channels={channels} />
      </div>
      {soldOut ? <SoldOutRibbon /> : null}
      {canSelect ? (
        <Hint label={CONTROL_HINTS.selectForBulk} openOnTap={false}>
          <Checkbox
            aria-label={`Selecionar ${product.title}`}
            checked={selected}
            onCheckedChange={(checked) => onSelectedChange(checked === true)}
            className="absolute top-3 left-3 size-5 bg-background"
          />
        </Hint>
      ) : null}
      {product.published ? <PublishedBadge /> : null}
      <StockFooter product={product} />
    </article>
  );
}
