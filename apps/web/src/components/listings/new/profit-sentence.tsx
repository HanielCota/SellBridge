import { formatCents } from "@sellbridge/shared/money";
import { type ReactNode } from "react";
import { profitTone } from "@/components/listings/profit-split";
import {
  estimateProfit,
  type ProductCost,
  type SaleChannels,
  wholeMarginPercent,
} from "@/features/listings/profit";
import { useFeeSchedule } from "@/features/reports/fee-schedule.queries";
import { cn } from "@/lib/utils";

function Strong({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={cn("font-medium text-foreground", className)}>{children}</span>;
}

/** The dashboard's headline voice for one sale: "Você lucra R$ 45,83 por venda, com 38% de margem." */
export function ProfitSentence({
  priceCents,
  product,
  channels,
}: {
  priceCents: number | null;
  product: ProductCost;
  channels: SaleChannels;
}) {
  const estimate = estimateProfit(priceCents, product, useFeeSchedule(), channels);
  if (!estimate) {
    return <p className="text-sm text-muted-foreground">Digite o preço para ver o lucro.</p>;
  }
  if (estimate.profitCents < 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Com esse preço você tem{" "}
        <Strong className="text-destructive">
          prejuízo de {formatCents(-estimate.profitCents)}
        </Strong>{" "}
        por venda.
      </p>
    );
  }
  const tone = profitTone(estimate.profitCents, estimate.marginPercent);
  return (
    <p className="text-sm text-muted-foreground">
      Você lucra <Strong className={tone}>{formatCents(estimate.profitCents)}</Strong> por venda,
      com <Strong className={tone}>{wholeMarginPercent(estimate.marginPercent)}% de margem</Strong>.
    </p>
  );
}
