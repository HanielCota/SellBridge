import { formatCents } from "@sellbridge/shared/money";
import { Button } from "@/components/ui/button";
import type { LinkProduct } from "@/features/fulfillment/link-products";
import { variantLabel } from "@/features/fulfillment/link-products";
import { cn } from "@/lib/utils";
import { ProductPhoto, stockLabel } from "./product-photo";

export interface SoldItemPick {
  label: string;
  quantity: number;
  product: LinkProduct | null;
  /** The screen proposed this product; false once the reseller chose another. */
  suggested: boolean;
}

const LOCKED_AFTER_SENDING =
  "Depois de enviar ao fornecedor, só a equipe consegue trocar o produto.";

function productName(product: LinkProduct): string {
  const variant = variantLabel(product);
  return variant === product.title
    ? product.title
    : `${product.modelTitle ?? product.title} · ${variant}`;
}

function costLine(product: LinkProduct, quantity: number): string {
  const each = `você paga ${formatCents(product.costCents)}`;
  if (quantity <= 1) {
    return each;
  }
  return `${each} por unidade (${quantity} unidades: ${formatCents(product.costCents * quantity)})`;
}

/** One sold item: the chosen product, what it costs and why it is there, with the link button. */
export function SingleSummary({
  pick,
  linking,
  onLink,
}: {
  pick: SoldItemPick;
  linking: boolean;
  onLink: () => void;
}) {
  const { product } = pick;
  return (
    <div className="grid gap-3 rounded-xl bg-muted/50 p-3 sm:flex sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {product === null ? null : <ProductPhoto imageUrl={product.imageUrl} />}
        <div className="min-w-0 text-sm">
          {product === null ? (
            <p className="font-medium">Toque no tamanho certo na lista acima.</p>
          ) : (
            <>
              <p className="font-medium break-words">{productName(product)}</p>
              <p className="text-muted-foreground">
                {product.supplierName} · {stockLabel(product.stock)} ·{" "}
                {costLine(product, pick.quantity)}
              </p>
              <p className="text-muted-foreground">
                {pick.suggested
                  ? "Já escolhido porque o nome, a cor e o tamanho batem com o anúncio."
                  : "Você escolheu este."}{" "}
                {LOCKED_AFTER_SENDING}
              </p>
            </>
          )}
        </div>
      </div>
      <Button type="button" disabled={product === null || linking} onClick={onLink}>
        {linking ? "Ligando…" : "Ligar este produto"}
      </Button>
    </div>
  );
}

/** Several sold items: each one with its product, the item being chosen for, the total and the button. */
export function SalePicksPanel({
  picks,
  activeIndex,
  linking,
  onActivate,
  onLink,
}: {
  picks: readonly SoldItemPick[];
  activeIndex: number;
  linking: boolean;
  onActivate: (index: number) => void;
  onLink: () => void;
}) {
  const chosen = picks.filter((pick) => pick.product !== null).length;
  const totalCents = picks.reduce(
    (sum, pick) => sum + (pick.product === null ? 0 : pick.product.costCents * pick.quantity),
    0,
  );
  return (
    <aside
      aria-label="Resumo da venda"
      className="grid content-start gap-3 rounded-xl bg-muted/50 p-3"
    >
      <div>
        <p className="font-medium">Resumo da venda</p>
        <p className="text-footnote text-muted-foreground">
          Toque num item para trocar o produto dele.
        </p>
      </div>
      <ul className="grid gap-2">
        {picks.map((pick, index) => (
          <li key={`${pick.label}-${index}`}>
            <PickRow
              pick={pick}
              active={index === activeIndex}
              onActivate={() => onActivate(index)}
            />
          </li>
        ))}
      </ul>
      <p className="text-sm">
        Você paga ao fornecedor <strong className="text-base">{formatCents(totalCents)}</strong>
      </p>
      <Button type="button" disabled={chosen < picks.length || linking} onClick={onLink}>
        {linking ? "Ligando…" : `Ligar os ${picks.length} produtos`}
      </Button>
      <p className="text-footnote text-muted-foreground">{LOCKED_AFTER_SENDING}</p>
    </aside>
  );
}

function PickRow({
  pick,
  active,
  onActivate,
}: {
  pick: SoldItemPick;
  active: boolean;
  onActivate: () => void;
}) {
  const { product } = pick;
  return (
    <button
      type="button"
      aria-current={active}
      onClick={onActivate}
      className={cn(
        "flex min-h-14 w-full items-center gap-3 rounded-xl border border-border bg-background p-2.5 text-left",
        active && "border-2 border-selected",
      )}
    >
      <ProductPhoto imageUrl={product?.imageUrl ?? null} size="small" />
      <span className="min-w-0 flex-1 text-sm">
        <span className="block font-medium">
          Vendido: {pick.label}
          {pick.quantity > 1 ? ` (${pick.quantity} unidades)` : ""}
        </span>
        <span className="block break-words text-muted-foreground">
          {product === null
            ? "Falta escolher o produto"
            : `✓ ${productName(product)} · ${formatCents(product.costCents * pick.quantity)}`}
        </span>
      </span>
    </button>
  );
}
