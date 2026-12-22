import { formatCents } from "@sellbridge/shared/money";
import { Icon } from "@/components/icons/icon";
import { AltArrowDownIcon } from "@/components/icons/solar";
import {
  FeeLines,
  PROFIT_SPLIT_COLORS,
  ProfitSplitBar,
  ProfitSplitLine,
  profitTone,
} from "@/components/listings/profit-split";
import { RatesNotes } from "@/components/listings/rates-notes";
import { type ListingProduct } from "@/features/listings/listing-form-schema";
import type { RatesSource } from "@/features/listings/mercado-livre-rates-note";
import { type ProfitEstimate } from "@/features/listings/profit";
import { cn } from "@/lib/utils";

function costLabel(product: ListingProduct): string {
  return product.catalogKind === "seller"
    ? "Seu custo por unidade"
    : "Custo por unidade do fornecedor";
}

function BillLines({
  product,
  estimate,
  priceCents,
}: {
  product: ListingProduct;
  estimate: ProfitEstimate;
  priceCents: number;
}) {
  const isLoss = estimate.profitCents < 0;
  return (
    <dl className="space-y-1.5 text-sm">
      <ProfitSplitLine
        swatch={PROFIT_SPLIT_COLORS.cost}
        label={costLabel(product)}
        value={formatCents(product.costCents)}
      />
      <FeeLines estimate={estimate} />
      <ProfitSplitLine
        swatch={isLoss ? PROFIT_SPLIT_COLORS.loss : PROFIT_SPLIT_COLORS.profit}
        label={isLoss ? "Seu prejuízo" : "Seu lucro"}
        value={formatCents(Math.abs(estimate.profitCents))}
        valueClassName={cn("font-medium", profitTone(estimate.profitCents, estimate.marginPercent))}
      />
      <div className="flex items-center justify-between border-t border-border pt-2 font-medium">
        <dt>Preço de venda</dt>
        <dd className="tabular-nums">{formatCents(priceCents)}</dd>
      </div>
    </dl>
  );
}

/** "Ver a conta": where the price goes, folded for whoever wants to check it. */
export function ProfitBill({
  product,
  estimate,
  priceCents,
  ratesSource,
}: {
  product: ListingProduct;
  estimate: ProfitEstimate;
  priceCents: number;
  /** Where the Mercado Livre numbers came from; null when they are the estimate. */
  ratesSource: RatesSource | null;
}) {
  return (
    <details className="group">
      <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 rounded-lg text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        Ver a conta
        <Icon
          icon={AltArrowDownIcon}
          aria-hidden="true"
          className="size-4 text-muted-foreground transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div id="price-bill" className="space-y-4 pt-1">
        <ProfitSplitBar
          costCents={product.costCents}
          feeCents={estimate.feeCents}
          profitCents={estimate.profitCents}
        />
        <BillLines product={product} estimate={estimate} priceCents={priceCents} />
        <RatesNotes ratesSource={ratesSource} weightGrams={product.weightGrams} />
      </div>
    </details>
  );
}
