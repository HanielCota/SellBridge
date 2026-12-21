import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { Icon } from "@/components/icons/icon";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cardMembersQueryOptions } from "@/features/catalog/card-members.queries";
import { cardView } from "@/features/catalog/model-card";
import { optionStockRows, sheetPhotos } from "@/features/catalog/product-sheet";
import type { SaleChannels } from "@/features/listings/profit";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { PriceLines } from "./catalog-product-card";
import { ProductVisual } from "./product-visual";

const PublishIcon = ACTION_ICONS.publish.icon;
const OPTION_SKELETONS = 3;

function stockWords(stock: number): string {
  return stock > 0 ? `${stock.toLocaleString("pt-BR")} em estoque` : "Esgotado";
}

/** The big photo and, when there are more, a row of thumbnails to switch it. */
function PhotoGallery({ product, title }: { product: SellableCatalogProduct; title: string }) {
  const photos = sheetPhotos(product);
  const [shownIndex, setShownIndex] = useState(0);
  const shown = photos[shownIndex] ?? photos[0] ?? null;
  return (
    <div className="grid gap-2">
      <ProductVisual
        imageUrl={shown}
        title={title}
        categoryName={product.categoryName}
        className="aspect-square rounded-2xl"
      />
      {photos.length > 1 ? (
        <div className="flex gap-2 overflow-x-auto">
          {photos.map((url, index) => (
            <button
              key={url}
              type="button"
              aria-label={`Ver foto ${index + 1} de ${photos.length}`}
              aria-pressed={index === shownIndex}
              onClick={() => setShownIndex(index)}
              className={cn(
                "size-14 shrink-0 overflow-hidden rounded-xl ring-2 ring-transparent focus-visible:ring-ring focus-visible:outline-none",
                index === shownIndex && "ring-foreground",
              )}
            >
              <img src={url} alt="" loading="lazy" className="size-full object-cover" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Each colour and size with the supplier's stock, so she knows what sells before publishing. */
function OptionStock({ product }: { product: SellableCatalogProduct }) {
  const members = useQuery(cardMembersQueryOptions(product));
  if (members.isError) {
    return <p className="text-sm text-destructive">{errorMessage(members.error)}</p>;
  }
  if (members.data === undefined) {
    return (
      <output className="grid gap-2" aria-label="Carregando cores e tamanhos">
        {Array.from({ length: OPTION_SKELETONS }, (_, index) => (
          <Skeleton key={index} className="h-11 rounded-xl" />
        ))}
      </output>
    );
  }
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-2xl bg-muted/60">
      {optionStockRows(members.data).map((row) => (
        <li
          key={row.productId}
          className="flex min-h-11 items-center justify-between gap-3 px-3.5 py-2 text-sm"
        >
          <span className="min-w-0 font-medium break-words">{row.label}</span>
          <span
            className={cn(
              "shrink-0 tabular-nums",
              row.stock > 0 ? "text-muted-foreground" : "font-medium text-destructive",
            )}
          >
            {stockWords(row.stock)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Publishing again would repeat the listing: the reason and its fix are in Publicações. */
function RefusedPublication() {
  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium text-destructive">
        O site de vendas recusou sua publicação deste produto. Ele não está à venda.
      </p>
      <Button asChild variant="outline" className="w-full sm:w-auto">
        <Link to="/publicacoes" search={{ status: "error" }}>
          Ver o motivo e o que fazer
        </Link>
      </Button>
    </div>
  );
}

/** Nothing left to sell: said in the place of the button. */
export function SheetSoldOut() {
  return <p className="text-sm font-medium text-destructive">Sem estoque no fornecedor.</p>;
}

/** Colours and sizes joined in one card open the publish window; a single product, its form. */
export function SheetPublishButton({
  product,
  opening,
  onPublishModel,
}: {
  product: SellableCatalogProduct;
  opening: boolean;
  onPublishModel: () => void;
}) {
  if (product.model !== null || product.looseGroup != null) {
    return (
      <Button className="w-full sm:w-auto" disabled={opening} onClick={onPublishModel}>
        <Icon icon={PublishIcon} weight="bold" aria-hidden="true" />
        {opening ? "Abrindo..." : "Publicar"}
      </Button>
    );
  }
  return (
    <Button asChild className="w-full sm:w-auto">
      <Link to="/publicacoes/nova" search={{ productId: product.id }}>
        <Icon icon={PublishIcon} weight="bold" aria-hidden="true" />
        Publicar
      </Link>
    </Button>
  );
}

/** The Catálogo's own action: publish, or why it cannot be published (again). */
export function CatalogSheetAction({
  product,
  opening,
  onPublishModel,
}: {
  product: SellableCatalogProduct;
  opening: boolean;
  onPublishModel: () => void;
}) {
  if (product.published && product.publishRefused === true) {
    return <RefusedPublication />;
  }
  if (product.published) {
    return <p className="text-sm text-muted-foreground">Você já publicou este produto.</p>;
  }
  if (cardView(product).stock <= 0) {
    return <SheetSoldOut />;
  }
  return <SheetPublishButton product={product} opening={opening} onPublishModel={onPublishModel} />;
}

/**
 * The product sheet a catalog card opens: photos, each colour and size with its stock, price,
 * cost and margin, and the supplier's description, with "Publicar" at the bottom. She sees the
 * whole product before deciding (decision of 12/12/2026). The supplier's page opens the same one
 * with its own `action`.
 */
export function CatalogProductSheet({
  product,
  channels,
  onOpenChange,
  action,
  step = null,
}: {
  /** The card whose sheet is open; null keeps it closed. */
  product: SellableCatalogProduct | null;
  channels: SaleChannels;
  onOpenChange: (open: boolean) => void;
  /** What she can do with the product, at the bottom. */
  action: ReactNode;
  /** A next question asked in the same window, in the place of the product. */
  step?: ReactNode;
}) {
  return (
    <Dialog open={product !== null} onOpenChange={onOpenChange}>
      {product === null ? null : (
        <DialogContent className="max-h-[90svh] grid-cols-[minmax(0,1fr)] gap-5 overflow-y-auto rounded-[1.75rem] p-5 sm:max-w-3xl">
          {step ?? <ProductDetails product={product} channels={channels} action={action} />}
        </DialogContent>
      )}
    </Dialog>
  );
}

function ProductDetails({
  product,
  channels,
  action,
}: {
  product: SellableCatalogProduct;
  channels: SaleChannels;
  action: ReactNode;
}) {
  const view = cardView(product);
  const soldOut = view.stock <= 0;
  const description = product.description.trim();
  return (
    <>
      <DialogHeader className="gap-1 pr-8">
        <DialogTitle className="text-xl font-semibold tracking-tight break-words">
          {view.title}
        </DialogTitle>
        <DialogDescription>
          {product.catalogKind === "seller" ? "Seu produto" : product.supplierName}
          {view.options === null ? null : ` · ${view.options}`}
        </DialogDescription>
      </DialogHeader>
      {/* Photo beside the facts on the computer, so the colours show without scrolling. */}
      <div className="grid gap-5 sm:grid-cols-2 sm:items-start">
        <PhotoGallery key={product.id} product={product} title={view.title} />
        <div className="grid gap-5">
          <PriceLines product={product} soldOut={soldOut} channels={channels} />
          <section className="grid gap-1.5" aria-labelledby={`${product.id}-options`}>
            <h3 id={`${product.id}-options`} className="px-3.5 text-xs text-muted-foreground">
              {view.options === null ? "Estoque no fornecedor" : "Cores e tamanhos no fornecedor"}
            </h3>
            <OptionStock product={product} />
          </section>
          {description === "" ? null : (
            <section className="grid gap-1.5" aria-labelledby={`${product.id}-description`}>
              <h3 id={`${product.id}-description`} className="px-3.5 text-xs text-muted-foreground">
                Descrição do fornecedor
              </h3>
              <p className="rounded-2xl bg-muted/60 px-3.5 py-3 text-sm whitespace-pre-line">
                {description}
              </p>
            </section>
          )}
        </div>
      </div>
      <DialogFooter className="sticky -bottom-5 -mx-5 -mb-5 bg-background/90 px-5 pt-3 pb-5 backdrop-blur">
        {action}
      </DialogFooter>
    </>
  );
}
