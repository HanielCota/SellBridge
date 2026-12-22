import { formatCents } from "@sellbridge/shared/money";
import { type ReactNode } from "react";
import { marketplaceFeeLabel } from "@/components/listings/profit-split";
import { HintedText } from "@/components/ui/hint";
import { type ListingProduct } from "@/features/listings/listing-form-schema";
import { missingWeightNote, type RatesSource } from "@/features/listings/mercado-livre-rates-note";
import { type ProfitEstimate } from "@/features/listings/profit";
import { TERM_HINTS } from "@/components/icons/action-icons";
import { cn } from "@/lib/utils";

function BillLine({ label, value }: { label: ReactNode; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt>{label}</dt>
      <dd className="whitespace-nowrap tabular-nums">{value}</dd>
    </div>
  );
}

/** "Em cada venda": where the price goes and, at the end, what is left for her. */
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
  const isLoss = estimate.profitCents < 0;
  const isApproximate = ratesSource === null || missingWeightNote(product.weightGrams) !== null;
  return (
    <div className="space-y-2">
      <section aria-labelledby="price-bill-title" className="rounded-xl bg-muted px-4 py-3.5">
        <h2 id="price-bill-title" className="text-sm font-semibold">
          Em cada venda
        </h2>
        <dl id="price-bill" className="mt-2 space-y-2 text-sm text-muted-foreground">
          <BillLine label="O cliente paga" value={formatCents(priceCents)} />
          <BillLine
            label={
              product.catalogKind === "seller"
                ? "Seu custo do produto"
                : "Produto, para o fornecedor"
            }
            value={`− ${formatCents(product.costCents)}`}
          />
          <BillLine
            label={
              <HintedText label={TERM_HINTS.marketplaceFee} className="hinted-term">
                {marketplaceFeeLabel(estimate)}
              </HintedText>
            }
            value={`− ${formatCents(estimate.feeCents)}`}
          />
          <div
            className={cn(
              "flex justify-between gap-3 border-t border-border pt-2.5 text-lg font-bold",
              isLoss ? "text-destructive" : "text-brand-text",
            )}
          >
            <dt>{isLoss ? "Você perde" : "Você ganha"}</dt>
            <dd className="tabular-nums">{formatCents(Math.abs(estimate.profitCents))}</dd>
          </div>
        </dl>
      </section>
      {isApproximate ? (
        <p className="text-sm text-muted-foreground">
          Conta aproximada: as taxas e o frete podem mudar na venda.
        </p>
      ) : null}
    </div>
  );
}
