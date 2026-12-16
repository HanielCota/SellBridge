import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type LinkModelGroup,
  type LinkProduct,
  productsByModel,
  variantLabel,
} from "@/features/fulfillment/link-products";
import { cn } from "@/lib/utils";
import { ProductPhoto, stockLabel } from "./product-photo";

/** Which product each sold item holds now, and which item the next tap chooses for. */
export interface PickState {
  activeIndex: number;
  picks: readonly (LinkProduct | null)[];
}

export function ModelResults({
  products,
  loading,
  state,
  onPick,
}: {
  products: LinkProduct[] | undefined;
  loading: boolean;
  state: PickState;
  onPick: (product: LinkProduct) => void;
}) {
  if (loading || products === undefined) {
    return <Skeleton className="h-40 w-full rounded-xl" />;
  }
  if (products.length === 0) {
    return (
      <p className="rounded-xl bg-muted/50 p-4 text-sm text-muted-foreground">
        Nenhum produto com esse nome. Tente menos palavras ou o código do produto.
      </p>
    );
  }
  const pickedIds = new Set(state.picks.map((pick) => pick?.id));
  return (
    <ul aria-label="Produtos encontrados" className="grid gap-2">
      {productsByModel(products).map((group, index) => (
        <ModelCard
          key={group.key}
          group={group}
          startsOpen={index === 0 || group.products.some((product) => pickedIds.has(product.id))}
          state={state}
          onPick={onPick}
        />
      ))}
    </ul>
  );
}

function ModelCard({
  group,
  startsOpen,
  state,
  onPick,
}: {
  group: LinkModelGroup;
  startsOpen: boolean;
  state: PickState;
  onPick: (product: LinkProduct) => void;
}) {
  const [open, setOpen] = useState(startsOpen);
  const only = group.products.length === 1 ? group.products[0] : undefined;
  if (only !== undefined && variantLabel(only) === only.title) {
    return <SingleProductCard product={only} state={state} onPick={onPick} />;
  }
  const holdsPick = group.products.some((product) =>
    state.picks.some((pick) => pick?.id === product.id),
  );
  const options = group.products.length;
  return (
    <li
      className={cn(
        "rounded-xl border border-border",
        holdsPick && "border-selected ring-1 ring-selected",
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-left"
      >
        <ProductPhoto imageUrl={group.products[0]?.imageUrl ?? null} />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 block text-sm font-medium break-words">{group.title}</span>
          <span className="block text-footnote text-muted-foreground">
            {group.supplierName} · {options === 1 ? "1 opção" : `${options} opções`}
          </span>
        </span>
        <span className="text-sm font-medium whitespace-nowrap">
          {open ? "Fechar" : "Ver tamanhos"}
        </span>
      </button>
      {open ? (
        <div className="flex flex-wrap gap-2 px-3 pb-3 sm:pl-[4.25rem]">
          {group.products.map((product) => (
            <VariantButton key={product.id} product={product} state={state} onPick={onPick} />
          ))}
        </div>
      ) : null}
    </li>
  );
}

/** A product outside a grid: nothing to open, it is chosen right on its line. */
function SingleProductCard({
  product,
  state,
  onPick,
}: {
  product: LinkProduct;
  state: PickState;
  onPick: (product: LinkProduct) => void;
}) {
  const holdsPick = state.picks.some((pick) => pick?.id === product.id);
  return (
    <li
      className={cn(
        "flex min-h-14 items-center gap-3 rounded-xl border border-border px-3 py-2",
        holdsPick && "border-selected ring-1 ring-selected",
      )}
    >
      <ProductPhoto imageUrl={product.imageUrl} />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 block text-sm font-medium break-words">{product.title}</span>
        <span className="block text-footnote text-muted-foreground">
          {product.supplierName} · {stockLabel(product.stock)}
        </span>
      </span>
      <VariantButton product={product} state={state} onPick={onPick} label="Escolher" />
    </li>
  );
}

function VariantButton({
  product,
  state,
  onPick,
  label = variantLabel(product),
}: {
  product: LinkProduct;
  state: PickState;
  onPick: (product: LinkProduct) => void;
  label?: string;
}) {
  const owner = state.picks.findIndex((pick) => pick?.id === product.id);
  const chosenHere = owner === state.activeIndex;
  const chosenForOther = owner !== -1 && !chosenHere;
  const soldOut = product.stock <= 0;
  return (
    <button
      type="button"
      aria-pressed={chosenHere}
      disabled={soldOut}
      onClick={() => onPick(product)}
      aria-label={`${variantLabel(product)}, código ${product.sku}${soldOut ? ", sem estoque" : ""}`}
      className={cn(
        "inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border bg-background px-3.5 text-sm",
        chosenHere && "border-2 border-selected bg-muted font-semibold",
        chosenForOther && "border-dashed border-muted-foreground",
        soldOut && "cursor-not-allowed text-muted-foreground line-through",
      )}
    >
      {chosenHere ? <span aria-hidden="true">✓</span> : null}
      {label}
      {chosenForOther ? <span className="text-xs text-muted-foreground">já escolhido</span> : null}
    </button>
  );
}
